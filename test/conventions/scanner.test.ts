import { describe, expect, it } from 'vitest';
import {
  findEmoji,
  findHardcodedStrings,
  findInlineStyleAttributes,
  findModuleMutableState,
  findNativeDialogs,
  isHumanText,
} from './scanner';

describe('isHumanText', () => {
  it('flags sentences and non-ASCII text', () => {
    expect(isHumanText("'Stop request received'")).toBe(true);
    expect(isHumanText("'停止を受け付けました'")).toBe(true);
  });

  it('allows markup declarations', () => {
    expect(isHumanText("'<!DOCTYPE html>'")).toBe(false);
  });

  it('still flags other markup that starts with <!', () => {
    expect(isHumanText("'<!-- Some text -->'")).toBe(true);
  });

  it('allows SQL statements that start with an uppercase keyword', () => {
    expect(isHumanText("'SELECT id, name FROM leads WHERE id = ?'")).toBe(false);
    expect(isHumanText('`  INSERT INTO leads (id) VALUES (?)`')).toBe(false);
    expect(isHumanText("'WITH t AS (SELECT 1) SELECT * FROM t'")).toBe(false);
  });

  it('still flags mixed-case and ordinary sentences', () => {
    expect(isHumanText("'Select your lead'")).toBe(true);
    expect(isHumanText("'Update your settings now'")).toBe(true);
    expect(isHumanText("'Please select a lead'")).toBe(true);
  });

  it('allows keys, codes, paths and identifiers', () => {
    expect(isHumanText("'lead.state.contacted'")).toBe(false);
    expect(isHumanText("'/api/leads'")).toBe(false);
    expect(isHumanText("'Asia/Tokyo'")).toBe(false);
    expect(isHumanText('`${base}/opt-out`')).toBe(false);
  });
});

describe('findHardcodedStrings', () => {
  it('reports string literals with user-facing text', () => {
    const src = "const title = 'Weekly report';\nconst key = 'report.title';";
    expect(findHardcodedStrings('a.ts', src)).toEqual([
      { file: 'a.ts', line: 1, rule: 'hardcoded-string', text: "'Weekly report'" },
    ]);
  });

  it('reports JSX text nodes', () => {
    const src = 'const v = <h1>Weekly report</h1>;';
    expect(findHardcodedStrings('a.tsx', src).map((f) => f.rule)).toContain('hardcoded-jsx-text');
  });

  it('ignores comments and module specifiers', () => {
    const src = "import { x } from 'some module';\n// Weekly report here\n/* Opt out page */";
    expect(findHardcodedStrings('a.ts', src)).toEqual([]);
  });
});

describe('findNativeDialogs', () => {
  it('reports alert, confirm and prompt calls', () => {
    const src = 'alert(msg);\nwindow.confirm(x);\nprompt(y);';
    expect(findNativeDialogs('a.ts', src)).toHaveLength(3);
  });

  it('reports the global object forms', () => {
    const src = 'globalThis.alert(a);\nself.confirm(b);';
    expect(findNativeDialogs('a.ts', src)).toHaveLength(2);
  });

  it('ignores methods and identifiers containing the names', () => {
    const src = 'dialog.confirm(x);\nbuildPrompt(y);\nconst alerted = 1;';
    expect(findNativeDialogs('a.ts', src)).toEqual([]);
  });
});

describe('findEmoji', () => {
  it('reports pictographic characters', () => {
    expect(findEmoji('a.md', 'ok \u{1F680}')).toHaveLength(1);
  });

  it('allows Japanese text and punctuation', () => {
    expect(findEmoji('a.md', '停止受付ページ（公開）— OK')).toEqual([]);
  });
});

describe('findModuleMutableState', () => {
  it('reports top-level let and var', () => {
    expect(findModuleMutableState('a.ts', 'let count = 0;\nexport var x = 1;')).toHaveLength(2);
  });

  it('allows const and indented let', () => {
    expect(findModuleMutableState('a.ts', 'const a = 1;\nfunction f() {\n  let b = 2;\n}')).toEqual([]);
  });
});

describe('findInlineStyleAttributes', () => {
  it('flags JSX style attributes (blocked by the nonce-only CSP)', () => {
    expect(findInlineStyleAttributes('a.tsx', '<div style="margin: 0">x</div>')).toHaveLength(1);
    expect(findInlineStyleAttributes('a.tsx', '<div style={{ margin: 0 }}>x</div>')).toHaveLength(1);
  });

  it('allows style elements and class attributes', () => {
    expect(findInlineStyleAttributes('a.tsx', '<style nonce={n}></style><div class="a">x</div>')).toEqual([]);
  });
});
