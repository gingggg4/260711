const OPENAI_API_URL = 'https://api.openai.com/v1/chat/completions';

function isValidDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isValidTime(value) {
  return typeof value === 'string' && /^\d{2}:\d{2}$/.test(value);
}

function sanitizeNumbers(numbers, bonus) {
  const valid =
    Array.isArray(numbers) &&
    numbers.length === 6 &&
    numbers.every((n) => Number.isInteger(n) && n >= 1 && n <= 45) &&
    new Set(numbers).size === 6 &&
    Number.isInteger(bonus) &&
    bonus >= 1 &&
    bonus <= 45 &&
    !numbers.includes(bonus);

  if (valid) {
    return { numbers: [...numbers].sort((a, b) => a - b), bonus };
  }

  const set = new Set();
  while (set.size < 7) set.add(Math.floor(Math.random() * 45) + 1);
  const all = [...set];
  const fallbackBonus = all.pop();
  return { numbers: all.sort((a, b) => a - b), bonus: fallbackBonus };
}

async function saveToSupabase(record) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    // Supabase 설정이 없으면 저장을 건너뛴다 (추천 기능 자체는 계속 동작).
    return;
  }

  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/rest/v1/saju_records`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: key,
        Authorization: `Bearer ${key}`,
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(record),
    });

    if (!response.ok) {
      const text = await response.text();
      console.error('Supabase 저장 실패:', response.status, text);
    }
  } catch (err) {
    console.error('Supabase 저장 오류:', err.message);
  }
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST 요청만 지원합니다.' });
    return;
  }

  const { birthDate, birthTime, gender } = req.body || {};

  if (!isValidDate(birthDate) || !isValidTime(birthTime)) {
    res.status(400).json({ error: '생년월일(YYYY-MM-DD)과 태어난 시간(HH:MM)을 정확히 입력해주세요.' });
    return;
  }

  const genderLabel = ['남성', '여성', '선택안함'].includes(gender) ? gender : '선택안함';

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    res.status(500).json({ error: '서버에 OPENAI_API_KEY가 설정되어 있지 않습니다.' });
    return;
  }

  const model = process.env.OPENAI_MODEL || 'gpt-5.4-mini';

  const systemPrompt = `당신은 사주명리학에 능통한 재미있는 운세 해설가입니다. 사용자의 생년월일과 태어난 시간을 바탕으로 사주(四柱)를 짧고 흥미롭게 해석하고, 그 기운에 어울리는 로또 번호 6개(1~45, 중복 없이)와 보너스 번호 1개(나머지와 중복되지 않게)를 추천합니다. 반드시 아래 JSON 형식으로만 답하세요:
{"analysis": "2~4문장의 한국어 사주 해석 및 오늘의 기운 설명", "numbers": [1~45 사이 서로 다른 정수 6개], "bonus": 1~45 사이 정수 (numbers와 중복 불가)}`;

  const userPrompt = `생년월일: ${birthDate}\n태어난 시간: ${birthTime}\n성별: ${genderLabel}`;

  try {
    const response = await fetch(OPENAI_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        response_format: { type: 'json_object' },
        temperature: 0.9,
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      res.status(502).json({ error: `OpenAI API 오류: ${text}` });
      return;
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || '{}';

    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch {
      parsed = {};
    }

    const { numbers, bonus } = sanitizeNumbers(parsed.numbers, parsed.bonus);
    const analysis =
      typeof parsed.analysis === 'string' && parsed.analysis.trim()
        ? parsed.analysis.trim()
        : '사주 기운을 바탕으로 번호를 추천했습니다.';

    await saveToSupabase({
      birth_date: birthDate,
      birth_time: birthTime,
      gender: genderLabel,
      analysis,
      numbers,
      bonus,
    });

    res.status(200).json({ analysis, numbers, bonus });
  } catch (err) {
    res.status(500).json({ error: `요청 처리 중 오류가 발생했습니다: ${err.message}` });
  }
};
