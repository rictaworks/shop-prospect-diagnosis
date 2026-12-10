import { describe, expect, it } from 'vitest';
import rawBannedPhrases from '../../config/banned-phrases.json';
import rawRules from '../../config/rules.json';
import { type BannedPhraseConfig, loadBannedPhrases, loadRules, type Rules } from '../../src/core/config';
import { calculatedFiguresOf, validateMessage, type ValidationContext } from '../../src/core/validate';
import type {
  Claim,
  DraftChannel,
  DraftResult,
  Observation,
  ObservationSet,
  ObservationItemId,
  SenderProfile,
  ValidationResult,
  ValidationRule,
  Violation,
} from '../../src/core/types';

const RULES: Rules = loadRules(rawRules);
const BANNED: BannedPhraseConfig = loadBannedPhrases(rawBannedPhrases);

const TRADE_NAME = 'テスト美容室';
const ADDRESSEE = `${TRADE_NAME} ご担当者様`;
const OPT_OUT_URL = 'https://opt.example.jp/stop/0123456789abcdef0123456789abcdef';
const SENDER: SenderProfile = {
  businessName: 'テスト株式会社',
  addressOrSourceUrl: 'https://example.com/company',
  contactUrl: 'https://example.com/contact',
};

const UNCONFIRMED: Observation<never> = { status: 'unconfirmed' };

function observed<V>(value: V): Observation<V> {
  return {
    status: 'confirmed',
    value,
    evidenceUrl: 'https://maps.example.jp/store/1',
    observedOn: '2026-12-01',
  };
}

function observations(overrides: Partial<ObservationSet> = {}): ObservationSet {
  const base: ObservationSet = {
    E1: observed('no'),
    E2: observed('no'),
    E3: observed('no'),
    M1: observed('store_site'),
    M2: observed('yes'),
    M3: observed('no'),
    D1: observed('yes'),
    D2: observed(12),
    D3: observed('yes'),
    D4: observed('2026-11-20'),
    C1: observed(35),
    C2: observed(1),
    C3: observed([20, 30] as const),
    A1: observed('yes'),
    A2: observed('yes'),
    A3: observed('yes'),
    R1: observed('no'),
  };
  return { ...base, ...overrides };
}

const INTRO = 'テスト株式会社です。';
const REPLY_OPTIONAL = '返信は任意です。';

const VALID_BODY = [
  ADDRESSEE,
  'テスト株式会社です。',
  '貴店の口コミは35件です。',
  '直近の口コミのうち1件にオーナー返信があります。',
  '口コミへの返信をご支援するサービスがあります。',
  'オンラインで15〜30分の説明をお打診させてください。返信は任意です。',
  '送信者: テスト株式会社 / https://example.com/company / https://example.com/contact',
  `配信停止: ${OPT_OUT_URL}`,
].join('\n');

const VALID_CLAIMS: readonly Claim[] = [
  { sentence: '貴店の口コミは35件です。', itemId: 'C1', figure: 35 },
  {
    sentence: '直近の口コミのうち1件にオーナー返信があります。',
    itemId: 'C2',
    figure: 1,
  },
];

function draft(body: string, claims: readonly Claim[] = VALID_CLAIMS): DraftResult {
  return { body, claims };
}

function context(overrides: Partial<ValidationContext> = {}): ValidationContext {
  return {
    observations: observations(),
    primaryAxis: 'selection',
    channel: 'email',
    sender: SENDER,
    tradeName: TRADE_NAME,
    optOutUrl: OPT_OUT_URL,
    ...overrides,
  };
}

function run(
  input: DraftResult,
  overrides: Partial<ValidationContext> = {},
  bannedPhrases: BannedPhraseConfig = BANNED,
): ValidationResult {
  return validateMessage(input, context(overrides), RULES, bannedPhrases);
}

function rulesOf(result: ValidationResult): ValidationRule[] {
  return result.sendable ? [] : result.violations.map((v) => v.rule);
}

function violationsOf(result: ValidationResult): readonly Violation[] {
  if (result.sendable) throw new Error('expected a failing result');
  return result.violations;
}

describe('validateMessage: passing draft', () => {
  it('accepts a draft that satisfies every rule', () => {
    expect(run(draft(VALID_BODY))).toEqual({ sendable: true });
  });

  it('accepts an instagram DM without the sender block when the stop URL is present', () => {
    const body = [ADDRESSEE, INTRO, '貴店の口コミは35件です。', REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n');
    const claims = [VALID_CLAIMS[0] as Claim];
    expect(run(draft(body, claims), { channel: 'instagram_dm' })).toEqual({
      sendable: true,
    });
  });
});

describe('validateMessage: evidence (5.3 根拠の対応)', () => {
  it('flags a claim that references an unconfirmed observation', () => {
    const result = run(
      draft(VALID_BODY, [VALID_CLAIMS[0] as Claim, { ...(VALID_CLAIMS[1] as Claim), itemId: 'C3', figure: null }]),
      {
        observations: observations({ C3: UNCONFIRMED }),
      },
    );
    expect(violationsOf(result)).toContainEqual({
      rule: 'evidence',
      claimIndex: 1,
    });
  });

  it('reports an unconfirmed observation without the sentence_missing reason (issue 75)', () => {
    const result = run(
      draft(VALID_BODY, [VALID_CLAIMS[0] as Claim, { ...(VALID_CLAIMS[1] as Claim), itemId: 'C3', figure: null }]),
      { observations: observations({ C3: UNCONFIRMED }) },
    );
    const evidence = violationsOf(result).filter((violation) => violation.rule === 'evidence');
    expect(evidence).toEqual([{ rule: 'evidence', claimIndex: 1 }]);
  });

  it('flags a claim whose item id is not an observation item', () => {
    const bogus = {
      ...(VALID_CLAIMS[0] as Claim),
      itemId: 'Z9' as ObservationItemId,
    };
    const result = run(draft(VALID_BODY, [bogus, VALID_CLAIMS[1] as Claim]));
    expect(violationsOf(result)).toContainEqual({
      rule: 'evidence',
      claimIndex: 0,
    });
  });

  it('passes when every referenced item is confirmed', () => {
    expect(rulesOf(run(draft(VALID_BODY)))).not.toContain('evidence');
  });
});

describe('validateMessage: figures (5.3 数値の一致)', () => {
  it('flags a claim figure that differs from the observed value', () => {
    const wrong = [{ ...(VALID_CLAIMS[0] as Claim), figure: 36 }, VALID_CLAIMS[1] as Claim];
    const result = run(draft(VALID_BODY, wrong));
    expect(violationsOf(result)).toContainEqual({
      rule: 'figures',
      claimIndex: 0,
    });
  });

  it('flags a number in the text that no claim states', () => {
    const body = `${VALID_BODY}\n写真は12枚あります。`;
    const result = run(draft(body));
    expect(violationsOf(result)).toContainEqual({ rule: 'figures' });
  });

  it('accepts a claim figure taken from a comparison count', () => {
    const body = [
      ADDRESSEE,
      INTRO,
      '同じ地域の比較店舗の口コミは20件です。',
      REPLY_OPTIONAL,
      `配信停止: ${OPT_OUT_URL}`,
    ].join('\n');
    const claims: Claim[] = [
      {
        sentence: '同じ地域の比較店舗の口コミは20件です。',
        itemId: 'C3',
        figure: 20,
      },
    ];
    expect(run(draft(body, claims), { channel: 'instagram_dm' })).toEqual({
      sendable: true,
    });
  });

  it('treats a comma-grouped number as one number', () => {
    const body = `${VALID_BODY}\n合計は1,200件です。`;
    expect(violationsOf(run(draft(body)))).toContainEqual({ rule: 'figures' });
  });

  it('detects full-width digits as figures (NFKC)', () => {
    const body = `${VALID_BODY}\n口コミ数は１２０件です。`;
    expect(violationsOf(run(draft(body)))).toContainEqual({ rule: 'figures' });
  });

  it('accepts a full-width figure that equals an observed value', () => {
    const body = VALID_BODY.replace('35件', '３５件');
    expect(rulesOf(run(draft(body)))).not.toContain('figures');
  });

  it.each(['三十六件', '百二十件', '千円', '二枚', '五割', '十年', '三ヶ月', '二十人', '一万円', '九十%'])(
    'flags the unobserved kanji numeral %s followed by a counter',
    (text) => {
      const body = `${VALID_BODY}\n${text}です。`;
      expect(violationsOf(run(draft(body)))).toContainEqual({ rule: 'figures' });
    },
  );

  it('accepts a kanji numeral that equals an observed value', () => {
    const body = VALID_BODY.replace('35件', '三十五件');
    expect(rulesOf(run(draft(body)))).not.toContain('figures');
  });

  it('flags a kanji numeral that cannot be converted', () => {
    const body = `${VALID_BODY}\n二三十件です。`;
    expect(violationsOf(run(draft(body)))).toContainEqual({ rule: 'figures' });
  });

  it('does not flag kanji numerals that carry no counter', () => {
    const body = `${VALID_BODY}\n十分に確認しました。`;
    expect(rulesOf(run(draft(body)))).not.toContain('figures');
  });

  it('does not count the stop URL token or the sender URLs as figures', () => {
    expect(rulesOf(run(draft(VALID_BODY)))).not.toContain('figures');
  });
});

describe('validateMessage: main axis (5.3 主課題の一致)', () => {
  it('flags a claim from an axis other than the primary axis', () => {
    const other = {
      sentence: '写真は12枚です。',
      itemId: 'D2' as const,
      figure: 12,
    };
    const result = run(draft(VALID_BODY, [other, VALID_CLAIMS[1] as Claim]));
    expect(violationsOf(result)).toContainEqual({
      rule: 'main_axis',
      claimIndex: 0,
    });
  });

  it('flags a claim from eligibility or channel items, which have no axis', () => {
    const channel = {
      sentence: 'メールは1件です。',
      itemId: 'M1' as const,
      figure: null,
    };
    const result = run(draft(VALID_BODY, [channel, VALID_CLAIMS[1] as Claim]));
    expect(violationsOf(result)).toContainEqual({
      rule: 'main_axis',
      claimIndex: 0,
    });
  });

  it('passes when every claim is on the primary axis', () => {
    expect(rulesOf(run(draft(VALID_BODY)))).not.toContain('main_axis');
  });
});

describe('validateMessage: banned phrases (5.3 禁止表現)', () => {
  it.each([
    ['必ず', 'guarantee'],
    ['上位表示を保証', 'guarantee'],
    ['口コミ代行', 'review_manipulation'],
    ['いたずらされます', 'fear_appeal'],
    ['評価点', 'rating_reference'],
  ])('flags "%s" as %s', (phrase, category) => {
    const result = run(draft(`${VALID_BODY}\n${phrase}`));
    expect(violationsOf(result)).toContainEqual({
      rule: 'banned_phrase',
      bannedCategory: category,
    });
  });

  it('reports one violation per category when several phrases of a category appear', () => {
    const result = run(draft(`${VALID_BODY}\n必ず確実に効果があります。`));
    const guarantee = violationsOf(result).filter((v) => v.bannedCategory === 'guarantee');
    expect(guarantee).toHaveLength(1);
  });

  it('detects phrases added by the operator in the configuration', () => {
    const extended: BannedPhraseConfig = {
      ...BANNED,
      rating_reference: [...BANNED.rating_reference, 'テスト追加語'],
    };
    const result = run(draft(`${VALID_BODY}\nテスト追加語を含みます。`), {}, extended);
    expect(violationsOf(result)).toContainEqual({
      rule: 'banned_phrase',
      bannedCategory: 'rating_reference',
    });
  });
});

describe('validateMessage: personal information (5.3 個人情報)', () => {
  it('flags a phone number in the text', () => {
    const result = run(draft(`${VALID_BODY}\nお電話は03-1234-5678です。`));
    expect(violationsOf(result)).toContainEqual({ rule: 'personal_info' });
  });

  it('flags an email address in the text', () => {
    const result = run(draft(`${VALID_BODY}\n連絡先は staff@example.jp です。`));
    expect(violationsOf(result)).toContainEqual({ rule: 'personal_info' });
  });

  it('flags a full-width phone number and a full-width email address', () => {
    const phone = run(draft(`${VALID_BODY}\n電話は０３－１２３４－５６７８です。`));
    expect(violationsOf(phone)).toContainEqual({ rule: 'personal_info' });
    const mail = run(draft(`${VALID_BODY}\n連絡先は ｉｎｆｏ＠ｅｘａｍｐｌｅ．ｃｏｍ です。`));
    expect(violationsOf(mail)).toContainEqual({ rule: 'personal_info' });
  });

  it.each([
    '(03)1234-5678',
    '03 1234 5678',
    '+81 3 1234 5678',
    '03\u22121234\u22125678',
    '03\u30FC1234\u30FC5678',
    '03\u20101234\u20155678',
    '03-1234-5678',
    '0312345678',
  ])('flags the phone format %s', (phone) => {
    const result = run(draft(`${VALID_BODY}\n電話は${phone}です。`));
    expect(violationsOf(result)).toContainEqual({ rule: 'personal_info' });
  });

  it.each(['03.1234.5678', '03/1234/5678', '090.1234.5678', '03 / 1234 / 5678'])(
    'flags the phone format with other separators %s',
    (phone) => {
      expect(violationsOf(run(draft(`${VALID_BODY}\n電話は${phone}です。`)))).toContainEqual({ rule: 'personal_info' });
    },
  );

  it('does not read a slash-separated date as a phone number', () => {
    expect(rulesOf(run(draft(`${VALID_BODY}\n05/12/2025`)))).not.toContain('personal_info');
  });

  it.each([
    'staff(at)example.jp',
    'staff[at]example.jp',
    'staff (at) example.jp',
    'staff[AT]example[dot]jp',
    'staff{at}example.co.jp',
  ])('flags the obfuscated email %s', (mail) => {
    expect(violationsOf(run(draft(`${VALID_BODY}\n連絡先は ${mail} です。`)))).toContainEqual({
      rule: 'personal_info',
    });
  });

  it.each([
    '\u200B',
    '\u200C',
    '\u200D',
    '\u2060',
    '\uFEFF',
    '\u00AD',
    '\u2061',
    '\u2062',
    '\u2063',
    '\u2064',
    '\u180E',
    '\u200E',
    '\u202E',
  ])('sees through the invisible character %j in a phone, an email and a banned phrase', (_unused) => {
    const zw = _unused;
    const phone = run(draft(`${VALID_BODY}\n電話は03-12${zw}34-5678です。`));
    expect(violationsOf(phone)).toContainEqual({ rule: 'personal_info' });
    const mail = run(draft(`${VALID_BODY}\n連絡先は staff@exa${zw}mple.jp です。`));
    expect(violationsOf(mail)).toContainEqual({ rule: 'personal_info' });
    const banned = run(draft(`${VALID_BODY}\n必${zw}ず`));
    expect(violationsOf(banned)).toContainEqual({
      rule: 'banned_phrase',
      bannedCategory: 'guarantee',
    });
  });

  it('leaves ordinary Japanese text and punctuation untouched by the invisible-character strip', () => {
    expect(run(draft(`${VALID_BODY}\n「ご都合のよい日時」をお知らせください。ー〜・`)).sendable).toBe(true);
  });

  it('does not flag a phone-like number inside the sender block', () => {
    const sender: SenderProfile = {
      ...SENDER,
      addressOrSourceUrl: '東京都渋谷区 03-1234-5678',
    };
    const body = VALID_BODY.replace(SENDER.addressOrSourceUrl, sender.addressOrSourceUrl);
    expect(rulesOf(run(draft(body), { sender }))).not.toContain('personal_info');
  });
});

describe('validateMessage: addressee (5.3 宛名)', () => {
  it('flags a first line that differs from the fixed format', () => {
    const body = VALID_BODY.replace(ADDRESSEE, `${TRADE_NAME}様`);
    expect(violationsOf(run(draft(body)))).toContainEqual({
      rule: 'addressee',
    });
  });

  it('flags a message whose first line is not the addressee at all', () => {
    const body = `${VALID_BODY.split('\n').slice(1).join('\n')}`;
    expect(violationsOf(run(draft(body)))).toContainEqual({
      rule: 'addressee',
    });
  });
});

describe('validateMessage: structure of 5.1 (introduction, request, observation points)', () => {
  const CHANNELS: readonly DraftChannel[] = ['email', 'contact_form', 'instagram_dm'];
  const bodyFor = (channel: DraftChannel, intro: string, reply: string): string => {
    const footer =
      channel === 'email'
        ? ['送信者: テスト株式会社 / https://example.com/company / https://example.com/contact']
        : [];
    return [ADDRESSEE, intro, '貴店の口コミは35件です。', reply, ...footer, `配信停止: ${OPT_OUT_URL}`]
      .filter((line) => line !== '')
      .join('\n');
  };
  const claims = [VALID_CLAIMS[0] as Claim];

  it.each(CHANNELS)('accepts the introduction and the optional-reply request on %s', (channel) => {
    expect(run(draft(bodyFor(channel, INTRO, REPLY_OPTIONAL), claims), { channel })).toEqual({ sendable: true });
  });

  it.each(CHANNELS)('flags a text without the sender name right after the addressee on %s', (channel) => {
    const result = run(draft(bodyFor(channel, 'はじめまして。', REPLY_OPTIONAL), claims), { channel });
    expect(violationsOf(result)).toContainEqual({ rule: 'sender_intro' });
  });

  it('flags a sender name that appears only further down, not as the introduction', () => {
    const body = [ADDRESSEE, 'はじめまして。', INTRO, REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n');
    expect(violationsOf(run(draft(body, claims), { channel: 'contact_form' }))).toContainEqual({
      rule: 'sender_intro',
    });
  });

  it('uses the registered sender name, not a fixed one', () => {
    const other: SenderProfile = { ...SENDER, businessName: '別の送信者株式会社' };
    const result = run(draft(bodyFor('contact_form', INTRO, REPLY_OPTIONAL), claims), {
      channel: 'contact_form',
      sender: other,
    });
    expect(violationsOf(result)).toContainEqual({ rule: 'sender_intro' });
    const own = bodyFor('contact_form', '別の送信者株式会社です。', REPLY_OPTIONAL);
    expect(run(draft(own, claims), { channel: 'contact_form', sender: other })).toEqual({ sendable: true });
  });

  it.each(CHANNELS)('flags a text that does not say the reply is optional on %s', (channel) => {
    const result = run(draft(bodyFor(channel, INTRO, ''), claims), { channel });
    expect(violationsOf(result)).toContainEqual({ rule: 'optional_reply' });
  });

  it('flags zero and three observation points as claim_count', () => {
    const three = [VALID_CLAIMS[0] as Claim, VALID_CLAIMS[0] as Claim, VALID_CLAIMS[0] as Claim];
    expect(violationsOf(run(draft(VALID_BODY, [])))).toContainEqual({ rule: 'claim_count' });
    expect(violationsOf(run(draft(VALID_BODY, three)))).toContainEqual({ rule: 'claim_count' });
  });

  it('accepts one and two observation points', () => {
    expect(run(draft(bodyFor('contact_form', INTRO, REPLY_OPTIONAL), claims), { channel: 'contact_form' })).toEqual({
      sendable: true,
    });
    expect(run(draft(VALID_BODY, VALID_CLAIMS))).toEqual({ sendable: true });
  });
});

describe('validateMessage: stop notice (5.3 停止の案内)', () => {
  it('flags a message without the stop page URL', () => {
    const body = VALID_BODY.replace(OPT_OUT_URL, 'https://example.com/none');
    expect(violationsOf(run(draft(body)))).toContainEqual({
      rule: 'opt_out_notice',
    });
  });

  it('requires the sender name, address and complaint contact for email', () => {
    const body = VALID_BODY.replace('https://example.com/contact', '');
    expect(violationsOf(run(draft(body)))).toContainEqual({
      rule: 'opt_out_notice',
    });
  });

  it('does not require the sender block for instagram DM', () => {
    const body = [ADDRESSEE, INTRO, '貴店の口コミは35件です。', REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n');
    const claims = [VALID_CLAIMS[0] as Claim];
    expect(rulesOf(run(draft(body, claims), { channel: 'instagram_dm' }))).not.toContain('opt_out_notice');
  });
});

describe('validateMessage: length (5.3 字数)', () => {
  it('accepts a message exactly at the channel limit', () => {
    const limit = RULES.messageLimits.email;
    const pad = 'あ'.repeat(limit - [...VALID_BODY].length);
    expect(rulesOf(run(draft(`${VALID_BODY}${pad}`)))).not.toContain('length');
  });

  it('flags a message one character over the channel limit', () => {
    const limit = RULES.messageLimits.email;
    const pad = 'あ'.repeat(limit - [...VALID_BODY].length + 1);
    expect(violationsOf(run(draft(`${VALID_BODY}${pad}`)))).toContainEqual({
      rule: 'length',
    });
  });

  it('uses the limit of the given channel', () => {
    const channel: DraftChannel = 'instagram_dm';
    const pad = 'あ'.repeat(RULES.messageLimits[channel] + 1);
    expect(violationsOf(run(draft(`${VALID_BODY}${pad}`), { channel }))).toContainEqual({ rule: 'length' });
  });
});

describe('validateMessage: adversarial input', () => {
  it('skips the pattern checks for an over-length body and returns the length violation quickly', () => {
    const body = `${ADDRESSEE}\n${'a'.repeat(100_000)}`;
    const started = performance.now();
    const result = run(draft(body));
    expect(performance.now() - started).toBeLessThan(50);
    expect(violationsOf(result)).toContainEqual({ rule: 'length' });
  });

  it('keeps the pattern checks linear for a body at the length limit', () => {
    const limit = RULES.messageLimits.email;
    const bodies = ['a', 'a.', 'a@a', '1,', '0 '].map((unit) => `${ADDRESSEE}\n${unit.repeat(limit)}`.slice(0, limit));
    const started = performance.now();
    for (const body of bodies) run(draft(body));
    expect(performance.now() - started).toBeLessThan(50);
  });
});

describe('validateMessage: multiple violations', () => {
  it('reports every violated rule in one call', () => {
    const body = [`${TRADE_NAME}様`, '必ず効果があります。', '電話 03-1234-5678', '貴店の口コミは99件です。'].join(
      '\n',
    );
    const result = run(draft(body));
    const rules = rulesOf(result);
    expect(rules).toEqual(
      expect.arrayContaining(['figures', 'banned_phrase', 'personal_info', 'addressee', 'opt_out_notice']),
    );
    expect(violationsOf(result).length).toBeGreaterThanOrEqual(5);
  });

  it('returns a non-empty violation list when sendable is false', () => {
    const result = run(draft(''));
    expect(result.sendable).toBe(false);
    expect(violationsOf(result).length).toBeGreaterThan(0);
  });
});

describe('validateMessage: claims bound to the text (5.3 根拠の対応・数値の一致・主課題の一致)', () => {
  it('flags a claim whose sentence was deleted from the text', () => {
    const body = VALID_BODY.replace('貴店の口コミは35件です。', '');
    const result = run(draft(body));
    expect(violationsOf(result)).toContainEqual({
      rule: 'evidence',
      claimIndex: 0,
      reason: 'sentence_missing',
    });
  });

  it('flags a claim whose sentence was edited in the text', () => {
    const body = VALID_BODY.replace('貴店の口コミは35件です。', '貴店の口コミは36件です。');
    const result = run(draft(body));
    expect(violationsOf(result)).toContainEqual({
      rule: 'evidence',
      claimIndex: 0,
      reason: 'sentence_missing',
    });
  });

  it('flags a claim with an empty sentence', () => {
    const result = run(draft(VALID_BODY, [{ sentence: '', itemId: 'C1', figure: 35 }, VALID_CLAIMS[1] as Claim]));
    expect(violationsOf(result)).toContainEqual({
      rule: 'evidence',
      claimIndex: 0,
      reason: 'sentence_missing',
    });
  });

  it('accepts a claim sentence that matches the text after full-width normalization', () => {
    const body = VALID_BODY.replace('貴店の口コミは35件です。', '貴店の口コミは３５件です。');
    const claims = [
      { sentence: '貴店の口コミは35件です。', itemId: 'C1', figure: 35 },
      VALID_CLAIMS[1] as Claim,
    ] as const;
    expect(run(draft(body, claims))).toEqual({ sendable: true });
  });

  it('accepts a hand-written figure once a claim re-enters it with its observed item', () => {
    const body = VALID_BODY.replace('貴店の口コミは35件です。', '貴店の口コミは35件です。掲載は12件です。');
    const claims: Claim[] = [...VALID_CLAIMS, { sentence: '掲載は12件です。', itemId: 'D2', figure: 12 }];
    expect(rulesOf(run(draft(body, claims)))).not.toContain('figures');
  });

  it('flags a hand-written figure that no claim states', () => {
    const body = VALID_BODY.replace('貴店の口コミは35件です。', '貴店の口コミは35件です。写真は6枚です。');
    expect(rulesOf(run(draft(body)))).toContain('figures');
  });

  it('flags a re-entered claim that references an off-axis item', () => {
    const body = VALID_BODY.replace('貴店の口コミは35件です。', '貴店の口コミは35件です。写真は6枚です。');
    const claims: Claim[] = [...VALID_CLAIMS, { sentence: '写真は6枚です。', itemId: 'E1', figure: null }];
    expect(rulesOf(run(draft(body, claims)))).toContain('main_axis');
  });
});

describe('validateMessage: calculated figures and dates (5.3 数値の一致・算出値と日付)', () => {
  const DISCOVERY_RUN = {
    channel: 'instagram_dm',
    primaryAxis: 'discovery',
  } as const;

  it('accepts the median of the comparison counts as a claim figure', () => {
    const sentence = '同じ地域の比較店舗の口コミ件数の中央値は25件です。';
    const body = [ADDRESSEE, INTRO, sentence, REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n');
    const claims: Claim[] = [{ sentence, itemId: 'C3', figure: 25 }];
    expect(run(draft(body, claims), { channel: 'instagram_dm' })).toEqual({
      sendable: true,
    });
  });

  it('flags a comparison median that differs from the calculated value', () => {
    const sentence = '同じ地域の比較店舗の口コミ件数の中央値は26件です。';
    const body = [ADDRESSEE, INTRO, sentence, REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n');
    const claims: Claim[] = [{ sentence, itemId: 'C3', figure: 26 }];
    expect(violationsOf(run(draft(body, claims), { channel: 'instagram_dm' }))).toContainEqual({
      rule: 'figures',
      claimIndex: 0,
    });
  });

  it('accepts a ratio of the review count to the comparison median', () => {
    const sentence = '貴店の口コミ件数は同地域の中央値の140%です。';
    const body = [ADDRESSEE, INTRO, sentence, REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n');
    const claims: Claim[] = [{ sentence, itemId: 'C1', figure: 140 }];
    expect(run(draft(body, claims), { channel: 'instagram_dm' })).toEqual({
      sendable: true,
    });
  });

  it('flags a ratio that differs from the calculated value', () => {
    const sentence = '貴店の口コミ件数は同地域の中央値の150%です。';
    const body = [ADDRESSEE, INTRO, sentence, REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n');
    const claims: Claim[] = [{ sentence, itemId: 'C1', figure: 150 }];
    expect(violationsOf(run(draft(body, claims), { channel: 'instagram_dm' }))).toContainEqual({
      rule: 'figures',
      claimIndex: 0,
    });
  });

  it('accepts the days from the Instagram last post to its observation date', () => {
    const sentence = 'Instagramの最終投稿から11日が経過しています。';
    const body = [ADDRESSEE, INTRO, sentence, REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n');
    const claims: Claim[] = [{ sentence, itemId: 'D4', figure: 11 }];
    expect(run(draft(body, claims), DISCOVERY_RUN)).toEqual({ sendable: true });
  });

  it('flags a day count that differs from the calculated value', () => {
    const sentence = 'Instagramの最終投稿から12日が経過しています。';
    const body = [ADDRESSEE, INTRO, sentence, REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n');
    const claims: Claim[] = [{ sentence, itemId: 'D4', figure: 12 }];
    expect(violationsOf(run(draft(body, claims), DISCOVERY_RUN))).toContainEqual({
      rule: 'figures',
      claimIndex: 0,
    });
  });

  it.each(['Instagramの最終投稿は11月20日です。', 'Instagramの最終投稿は2026年11月20日です。'])(
    'accepts the observed last-post date written in the text: %s',
    (sentence) => {
      const body = [ADDRESSEE, INTRO, sentence, REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n');
      const claims: Claim[] = [{ sentence, itemId: 'D4', figure: null }];
      expect(run(draft(body, claims), DISCOVERY_RUN)).toEqual({
        sendable: true,
      });
    },
  );

  it('accepts the observation date written in the text', () => {
    const sentence = '確認日は12月1日です。';
    const body = [ADDRESSEE, INTRO, sentence, REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n');
    const claims: Claim[] = [{ sentence, itemId: 'D1', figure: null }];
    expect(run(draft(body, claims), DISCOVERY_RUN)).toEqual({ sendable: true });
  });

  it('flags a date that is neither the last-post date nor an observation date', () => {
    const sentence = 'Instagramの最終投稿は12月8日です。';
    const body = [ADDRESSEE, INTRO, sentence, REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n');
    const claims: Claim[] = [{ sentence, itemId: 'D4', figure: null }];
    expect(violationsOf(run(draft(body, claims), DISCOVERY_RUN))).toContainEqual({ rule: 'figures' });
  });
  const imRun = { channel: 'instagram_dm' } as const;
  function onlyClaim(
    sentence: string,
    itemId: ObservationItemId,
    figure: number | null,
    overrides: Partial<ValidationContext> = {},
  ) {
    const body = [ADDRESSEE, INTRO, sentence, REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n');
    return run(draft(body, [{ sentence, itemId, figure }]), {
      ...imRun,
      ...overrides,
    });
  }
  const MEDIAN_SENTENCE = (n: string) => `同じ地域の比較店舗の口コミ件数の中央値は${n}件です。`;
  const RATIO_SENTENCE = (n: number) => `貴店の口コミ件数は同地域の中央値の${n}%です。`;

  it('flags the ratio when C3 has fewer stores than the comparison minimum', () => {
    const set = observations({ C3: observed([25] as const) });
    expect(violationsOf(onlyClaim(RATIO_SENTENCE(140), 'C1', 140, { observations: set }))).toContainEqual({
      rule: 'figures',
      claimIndex: 0,
    });
  });

  it('flags the ratio when every comparison count is zero', () => {
    const set = observations({ C3: observed([0, 0, 0] as const) });
    expect(violationsOf(onlyClaim(RATIO_SENTENCE(0), 'C1', 0, { observations: set }))).toContainEqual({
      rule: 'figures',
      claimIndex: 0,
    });
  });

  it('allows no calculated figure when C3 is unconfirmed', () => {
    const set = observations({ C3: UNCONFIRMED });
    expect(rulesOf(onlyClaim(RATIO_SENTENCE(140), 'C1', 140, { observations: set }))).toContain('figures');
  });

  it('allows no calculated ratio when C1 is unconfirmed', () => {
    const set = observations({ C1: UNCONFIRMED });
    expect(rulesOf(onlyClaim(RATIO_SENTENCE(140), 'C1', 140, { observations: set }))).toContain('figures');
  });

  it('uses the average of the middle two counts for an even number of stores', () => {
    const set = observations({ C3: observed([10, 20, 25, 40] as const) });
    expect(onlyClaim(MEDIAN_SENTENCE('22.5'), 'C3', 22.5, { observations: set })).toEqual({ sendable: true });
  });

  it('uses the middle count for an odd number of stores', () => {
    const set = observations({ C3: observed([40, 10, 22] as const) });
    expect(onlyClaim(MEDIAN_SENTENCE('22'), 'C3', 22, { observations: set })).toEqual({ sendable: true });
  });

  it('rounds the ratio to a whole percent (35 / 30 = 116.67 -> 117)', () => {
    const set = observations({ C3: observed([30, 30] as const) });
    expect(onlyClaim(RATIO_SENTENCE(117), 'C1', 117, { observations: set })).toEqual({ sendable: true });
    expect(violationsOf(onlyClaim(RATIO_SENTENCE(116), 'C1', 116, { observations: set }))).toContainEqual({
      rule: 'figures',
      claimIndex: 0,
    });
  });

  it('flags the median claimed under C1 and the day count claimed under C3', () => {
    expect(violationsOf(onlyClaim(MEDIAN_SENTENCE('25'), 'C1', 25))).toContainEqual({ rule: 'figures', claimIndex: 0 });
    expect(violationsOf(onlyClaim('比較店舗の口コミは11件です。', 'C3', 11))).toContainEqual({
      rule: 'figures',
      claimIndex: 0,
    });
  });

  it('flags a date whose year differs from the observed one', () => {
    const result = run(
      draft([ADDRESSEE, INTRO, 'Instagramの最終投稿は2025年11月20日です。', REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n'), [
        {
          sentence: 'Instagramの最終投稿は2025年11月20日です。',
          itemId: 'D4',
          figure: null,
        },
      ]),
      DISCOVERY_RUN,
    );
    expect(violationsOf(result)).toContainEqual({ rule: 'figures' });
  });

  it.each([
    'Instagramの最終投稿は2026-11-20です。',
    'Instagramの最終投稿は2026/11/20です。',
    'Instagramの最終投稿は２０２６年１１月２０日です。',
  ])('accepts the observed date in this form: %s', (sentence) => {
    expect(onlyClaim(sentence, 'D4', null, DISCOVERY_RUN)).toEqual({
      sendable: true,
    });
  });

  it.each(['Instagramの最終投稿は2025-11-20です。', 'Instagramの最終投稿は2026/11/21です。'])(
    'flags a date in this form that is not observed: %s',
    (sentence) => {
      expect(violationsOf(onlyClaim(sentence, 'D4', null, DISCOVERY_RUN))).toContainEqual({ rule: 'figures' });
    },
  );
});

// Issue 75: the values the draft prompt may state come from the same helper as the F5 check, so they never disagree.
describe('calculatedFiguresOf (5.2, 5.3)', () => {
  it('gives the comparison median, the rounded ratio and the days since the last post', () => {
    expect(calculatedFiguresOf('C3', observations(), RULES)).toEqual([25]);
    expect(calculatedFiguresOf('C1', observations(), RULES)).toEqual([140]);
    expect(calculatedFiguresOf('D4', observations(), RULES)).toEqual([11]);
  });

  it('gives nothing for an item without a calculated value or an unconfirmed input', () => {
    expect(calculatedFiguresOf('D2', observations(), RULES)).toEqual([]);
    expect(calculatedFiguresOf('D4', observations({ D4: UNCONFIRMED }), RULES)).toEqual([]);
  });

  it('a claim stating the helper value passes the figures check', () => {
    const [days] = calculatedFiguresOf('D4', observations(), RULES);
    const sentence = `Instagramの最終投稿から${days}日が経過しています。`;
    const body = [ADDRESSEE, INTRO, sentence, REPLY_OPTIONAL, `配信停止: ${OPT_OUT_URL}`].join('\n');
    const claims: Claim[] = [{ sentence, itemId: 'D4', figure: days ?? null }];
    expect(run(draft(body, claims), { channel: 'instagram_dm', primaryAxis: 'discovery' })).toEqual({ sendable: true });
  });
});
