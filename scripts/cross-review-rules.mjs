// 모두품 채용공고 원문 교차검수 결정론적 규칙 엔진 (로컬 AI 학습 없음, 순수 검증 전용)
// 우선순위 6대 항목:
// 1. 연령 및 제대군인 예외 조건 검사
// 2. 계약기간과 근무기간 합산·제외·전환불가·수습 조건 검사
// 3. 급여 단위·접수일·고용형태 원문 자체 충돌 검사 (충돌 시 임의 게시 금지 -> 보류)
// 4. 접수 금지 경로·취소·양식불합격·자필서명·우편소인/도착·전화확인·인성검사 미응시 불가 검사
// 5. 필수서류·장애인증명서 필수 기재사항·공단 추천·자격증 취득기한·중복지원 금지 검사
// 6. 숫자·날짜·부정어 보존(퇴행 방지) 검사

const normDate = (y, m, d) => `${y}-${String(Number(m)).padStart(2, '0')}-${String(Number(d)).padStart(2, '0')}`

const asText = (v) => (Array.isArray(v) ? v.join(' ') : String(v ?? ''))

/**
 * 1) 원문 자체 모순·충돌 탐지 (발견 시 임의 수정 게시 금지 -> hold 처리)
 */
export function detectSourceConflicts(sourceText, job = {}) {
  const text = String(sourceText ?? '')
  const conflicts = []

  // (A) 급여 단위 충돌: 본문에는 '봉급월액' 지급이라 하고 표 머리글에는 '기본연봉'에 월급 수준(150만~450만원)을 적은 경우 (예: gojobs-403385 정읍시)
  if (/봉급\s*월액[^\n]{0,60}지급|가\.\s*봉급\s*월액/.test(text)) {
    const m = /기본\s*연봉[\s\S]{1,100}?([1-4],\d{3},\d{3})\s*원/.exec(text)
    if (m) {
      conflicts.push({
        code: 'pay_unit_conflict',
        detail: `원문 본문은 '봉급월액' 지급이나 표에는 '기본연봉 ${m[1]}원'(월급 수준 금액)으로 표기 충돌`,
      })
    }
  }

  // (B) 접수 시작일 충돌: 공고 상단 메타('접수 시작 YYYY-MM-DD')와 본문/첨부('접수기간 : YYYY. M. D. ~') 불일치 (예: gojobs-403385 01-01 vs 12.31)
  const metaStart = /접수\s*시작\s*(20\d{2}-\d{2}-\d{2})/.exec(text)
  if (metaStart) {
    const bodyStarts = new Set()
    const re = /(?:응시원서\s*접수\s*기간|원서\s*접수\s*기간|접수\s*기간)\s*[:：|]?\s*[‘'"]?(?:(20\d{2})|(\d{2}))\s*\.\s*(\d{1,2})\s*\.\s*(\d{1,2})/g
    for (const m of text.matchAll(re)) {
      const y = m[1] || `20${m[2]}`
      bodyStarts.add(normDate(y, m[3], m[4]))
    }
    if (bodyStarts.size > 0 && !bodyStarts.has(metaStart[1])) {
      conflicts.push({
        code: 'start_date_conflict',
        detail: `목록 상단 접수 시작일(${metaStart[1]})과 본문·첨부 접수 시작일(${[...bodyStarts].join(', ')}) 불일치`,
      })
    }
  }

  // (C) 고용형태·계약기간 충돌: 메타가 '기간제근로자' 또는 서식이 '휴직대체'인데 첨부 본문은 '정년(기한의 정함이 없음)'인 경우 (예: gojobs-403375 서울출입국)
  const headerSlice = text.slice(0, 1200)
  const hasFixedTermMeta = /채용\s*직급\s*기간제근로자/.test(headerSlice)
  const hasLeaveSubForm = /공무직근로자\s*-\s*휴직대체/.test(text)
  const hasPermanentBody = /계약일\s*[~∼]\s*정년[\s(]*(?:기한의\s*정함이\s*없음|기간의\s*정함이\s*없음)/.test(text)
  if (hasPermanentBody && (hasFixedTermMeta || hasLeaveSubForm) && !job?.mixed) {
    conflicts.push({
      code: 'contract_type_conflict',
      detail: `고용형태 충돌: 상단/서식은 '${[hasFixedTermMeta ? '기간제근로자' : '', hasLeaveSubForm ? '휴직대체' : ''].filter(Boolean).join('·')}'이나 본문 계약기간은 '계약일~정년(기한의 정함이 없음)'으로 모순`,
    })
  }

  return conflicts
}

/**
 * 2) 기존 자동검사(verifyEasy)가 놓치는 6대 핵심 자격·근무·접수·서류 누락 탐지
 */
export function detectSummaryOmissions(sourceText, easy = {}, job = {}) {
  const text = String(sourceText ?? '')
  const omissions = []
  const whoText = asText(easy.누가)
  const timeText = asText(easy.일하는시간)
  const applyText = asText(easy.접수)
  const roleText = asText(easy.무슨일고용)
  const allEasy = [easy.언제까지, roleText, easy.어디서, whoText, easy.몇명, easy.무슨일, timeText, easy.급여, applyText, easy.문의, easy.연장]
    .map(asText)
    .join(' ')

  // ① 연령 및 제대군인 예외 조건 (장애인 모집 대상에 청년 연령 상한이 적용될 때 제대군인 연장 누락 검사)
  if (/(?:만\s*)?3[0-9]\s*세\s*이하/.test(whoText) && /제대군인[\s\S]{0,180}?(?:연령\s*연장|상한\s*연장|세\)\s*까지\s*연장)/.test(text)) {
    if (!/제대군인|복무\s*기간/.test(whoText)) {
      omissions.push({
        code: 'veteran_age_extension',
        field: '누가',
        detail: '원문에 청년 연령 제한에 대한 제대군인 복무기간별 연령 상한 연장 조건이 있으나 누가 칸에 누락됨',
      })
    }
  }

  // ② 계약·근무기간 합산 제한 및 육아휴직 대체 등 제외 예외
  if (/(?:근무\s*기간|계약\s*기간)[^\n]{0,30}합산하여\s*\d+\s*(?:개월|년)[^\n]{0,25}(?:초과|넘)/.test(text)) {
    if (!/합산|합쳐/.test(whoText)) {
      omissions.push({
        code: 'cumulative_contract_limit',
        field: '누가',
        detail: '원문에 기존 계약직 근무기간과 이번 채용 근무기간을 합산해 제한하는 조건이 있으나 누가 칸에 합산 기준이 누락됨',
      })
    }
    if (/육아휴직\s*대체인력[^\n]{0,35}(?:합산\s*기간에서\s*)?제외/.test(text) && !/육아휴직/.test(whoText)) {
      omissions.push({
        code: 'cumulative_contract_exception',
        field: '누가',
        detail: '원문에 육아휴직 대체인력 근무기간은 합산 기간에서 제외한다는 예외 조건이 있으나 누가 칸에 누락됨',
      })
    }
  }

  // 정규직/무기계약직/공무직 전환 불가 명시 누락 (기간제·인턴 공고)
  if (/기간제|인턴/.test(roleText) && /(?:정규직|무기계약직|공무직)[^\n]{0,20}전환\s*대상(?:은|이)?\s*아님/.test(text)) {
    if (!/전환\s*대상|전환되지/.test(allEasy)) {
      omissions.push({
        code: 'no_permanent_conversion',
        field: '무슨일고용',
        detail: '원문에 정규직·무기계약직(또는 공무직) 전환 대상이 아니라고 명시되어 있으나 요약에 누락됨',
      })
    }
  }

  // ③ 중복지원 금지 & 장애인고용공단 추천 필수
  if (/(?:채용\s*공고\s*내\s*|분야별\s*|부문의\s*|간\s*)?중복\s*(?:지원|접수)(?:은|는)?\s*불가|•\s*중복지원\s*불가/.test(text)) {
    const hasNoDupRule = /(?:중복\s*(?:지원|접수)|함께\s*지원)[^\n.!?]{0,20}(?:불가|안\s*돼|안\s*되|금지|할\s*수\s*없|안\s*됨|어려움)|(?:불가|금지)[^\n.!?]{0,15}중복\s*(?:지원|접수)/.test(allEasy)
    if (!hasNoDupRule) {
      omissions.push({
        code: 'no_duplicate_application',
        field: '누가',
        detail: '원문에 채용 분야 간 중복지원(중복접수) 불가 조건이 명시되어 있으나 요약에 누락되거나 반대로 기재됨',
      })
    }
  }

  const recLines = text.split(/\r?\n/).filter((ln) => /(?:한국장애인고용공단|장애인고용공단|장애인공단)[^\n]{0,25}추천/.test(ln))
  const hasMandatoryRec = recLines.some((ln) => !/우대|가점|가산|선택|희망|가능/.test(ln))
  if (hasMandatoryRec) {
    if (!/추천/.test(`${whoText} ${applyText}`)) {
      omissions.push({
        code: 'kead_recommendation_required',
        field: '접수',
        detail: '원문에 한국장애인고용공단 추천 필수(또는 1차 공단 추천) 요건이 있으나 누가·접수 칸에 누락됨',
      })
    }
  }

  // ④ 필수 자격증(및 취득 인정 기한) & 연장·휴일근무·근무시간 변동 가능성
  const certLines = (Array.isArray(easy.누가) ? easy.누가 : [whoText]).filter((l) => /자격증|면허/.test(String(l)))
  const hasRequiredCert = text.split(/\r?\n/).some((ln) =>
    !/우대|가점|가산|선택/.test(ln) &&
    /(?:자격증|면허)[^\n]{0,20}(?:소지자|보유자|취득자)에\s*한함|(?:필수\s*자격|자격\s*요건|응시\s*자격)[^\n]{0,40}(?:자격증|면허)[^\n]{0,25}(?:소지|보유|취득|필수)/.test(ln)
  )
  if (hasRequiredCert && !certLines.length) {
    omissions.push({
      code: 'required_certificate_missing',
      field: '누가',
      detail: '원문에 필수 자격증(또는 면허) 요건이 명시되어 있으나 누가 칸에 누락됨',
    })
  }
  const certJoined = certLines.join(' ')
  const certCutoff = /(?:자격증|자격\s*및\s*학위)[^\n]{0,45}(?:공고\s*개시일|접수\s*마감일|원서접수\s*마감일|최종\s*시험일|면접\s*시험일)[^\n]{0,35}(?:이전\s*취득|기준\s*유효|한함)/.exec(text)
  if (certCutoff && (!certLines.length || !/개시일|마감일|전에\s*취득|이전\s*취득|유효/.test(certJoined))) {
    omissions.push({
      code: 'certificate_cutoff_date',
      field: '누가',
      detail: `원문에 자격증 취득 인정 기준일("${certCutoff[0].replace(/\s+/g, ' ').slice(0, 60)}")이 명시되어 있으나 누가 칸에 누락됨`,
    })
  }

  if (/연장\s*(?:및|·)\s*휴일\s*근무\s*가능|시간외\s*근무\s*및\s*주말\s*근무/.test(text)) {
    if (!/연장\s*근무|시간외\s*근무|휴일\s*근무|주말\s*근무/.test(timeText)) {
      omissions.push({
        code: 'overtime_holiday_work',
        field: '일하는시간',
        detail: '원문에 연장근무·휴일(주말)근무 가능 조건이 명시되어 있으나 일하는시간 칸에 누락됨',
      })
    }
  }
  if (/근무\s*시간은[^\n]{0,30}(?:사정에\s*따라|운영\s*상황에\s*따라)\s*변동/.test(text)) {
    if (!/바뀔|변동|변경/.test(timeText)) {
      omissions.push({
        code: 'work_hours_changeable',
        field: '일하는시간',
        detail: '원문에 기관 사정에 따라 근무시간이 변동될 수 있다는 조건이 있으나 일하는시간 칸에 누락됨',
      })
    }
  }

  // ⑤ 접수 핵심 조건 (양식 미준수 불합격·자필서명·우편 소인/도착·전화확인·응시수수료·인성검사 미응시 탈락)
  if (/별도\s*양식[^\n]{0,25}불합격|서식을\s*임의로\s*변경[^\n]{0,25}제외/.test(text)) {
    if (!/양식|서식/.test(applyText)) {
      omissions.push({
        code: 'strict_form_disqualification',
        field: '접수',
        detail: '원문에 지정 서식(별지 양식) 외 제출 또는 임의 변경 시 불합격/심사 제외 경고가 있으나 접수 칸에 누락됨',
      })
    }
  }
  if (/자필\s*서명[^\n]{0,25}필수|타이핑\s*불가|자필\s*서명된\s*것에\s*한하여/.test(text)) {
    if (!/자필|서명|도장/.test(applyText)) {
      omissions.push({
        code: 'handwritten_signature_required',
        field: '접수',
        detail: '원문에 자필 서명(또는 도장 날인) 필수·타이핑 불가 조건이 있으나 접수 칸에 누락됨',
      })
    }
  }
  if (/등기\s*우편|우편\s*접수/.test(text)) {
    if (/우편\s*소인에\s*한하여|마감일[^\n]{0,20}소인/.test(text) && !/소인/.test(applyText)) {
      omissions.push({
        code: 'postal_postmark_rule',
        field: '접수',
        detail: '원문에 등기우편 마감일 소인 기준 유효 조건이 있으나 접수 칸에 누락됨',
      })
    }
    if (/우편\s*접수\s*시\s*필히\s*담당자에게\s*연락|팩스는\s*접수\s*후\s*전화로\s*확인/.test(text) && !/전화|연락해\s*접수|접수\s*여부\s*확인/.test(applyText)) {
      omissions.push({
        code: 'postal_phone_confirmation',
        field: '접수',
        detail: '원문에 우편/팩스 접수 후 담당자에게 연락해 접수 여부를 확인하라는 필수 안내가 있으나 접수 칸에 누락됨',
      })
    }
  }
  if (/응시\s*수수료\s*[:：]/.test(text) && !/수수료|수입증지|통상환/.test(applyText)) {
    omissions.push({
      code: 'application_fee_missing',
      field: '접수',
      detail: '원문에 응시수수료(수입증지·통상환증서·면제 조건)가 있으나 접수 칸에 누락됨',
    })
  }
  if (/인성\s*검사[^\n]{0,45}미\s*응시할\s*경우\s*면접\s*전형\s*응시\s*불가/.test(text)) {
    if (!/인성\s*검사/.test(applyText)) {
      omissions.push({
        code: 'personality_test_mandatory',
        field: '접수',
        detail: '원문에 온라인 인성검사 미응시 시 면접전형 응시가 불가하다는 필수 전형 조건이 있으나 접수 칸에 누락됨',
      })
    }
  }

  // ⑥ 필수 제출서류 및 장애인증명서 필수 표기사항
  if (/응시원서|입사지원서/.test(text) && /자기소개서/.test(text)) {
    const mentionsDocs = /응시원서|입사지원서|자기소개서|이력서|직무수행계획서|개인정보|장애인\s*증명/.test(applyText)
    if (!mentionsDocs) {
      omissions.push({
        code: 'required_documents_missing',
        field: '접수',
        detail: '원문에 필수 제출서류(응시원서/입사지원서, 자기소개서 등)가 명시되어 있으나 접수 칸에 구체적 서류 안내가 누락됨',
      })
    }
  }
  if (/주장애\s*및\s*장애\s*정도|종합\s*장애\s*정도/.test(text)) {
    if (!/주장애|종합\s*장애\s*정도|장애\s*정도/.test(applyText)) {
      omissions.push({
        code: 'disability_cert_required_fields',
        field: '접수',
        detail: '원문에 장애인증명서 발급 시 주장애 및 종합 장애 정도 표기 필수 조건이 있으나 접수 칸에 누락됨',
      })
    }
  }

  return omissions
}

/**
 * 3) 수정 전후 핵심 정보(마감 시각, 핵심 부정어/경고) 퇴행 방지 검사
 */
export function verifyPreservation(prevEasy, nextEasy) {
  const issues = []
  if (!prevEasy || !nextEasy) return { ok: true, issues }

  // 마감 시각 보존: 이전 '언제까지'에 HH:MM 시각이 있었는데 새 '언제까지'에서 시각 자체가 사라진 경우 차단
  const prevClock = /(\d{1,2})\s*[:：]\s*(\d{2})/.exec(asText(prevEasy.언제까지))
  if (prevClock) {
    const nextDeadline = asText(nextEasy.언제까지)
    if (!/(\d{1,2})\s*(?:[:：]\s*\d{2}|시)/.test(nextDeadline)) {
      issues.push(`언제까지 칸에서 기존 마감 시각(${prevClock[0]})이 유실됨`)
    }
  }

  // 핵심 경고·제한 키워드 보존
  const prevAll = Object.values(prevEasy).map(asText).join(' ')
  const nextAll = Object.values(nextEasy).map(asText).join(' ')
  for (const kw of ['고용24', '별도 안내 없이', '추천', '경증', '중증']) {
    if (prevAll.includes(kw) && !nextAll.includes(kw)) {
      issues.push(`기존 요약에 있던 핵심 제한 조건('${kw}')이 수정본에서 유실됨`)
    }
  }

  return { ok: issues.length === 0, issues }
}
