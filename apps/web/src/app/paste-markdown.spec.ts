import { describe, expect, it } from 'vitest';
import { htmlToMarkdown } from './paste-markdown';

const convert = (html: string) => htmlToMarkdown(html);

describe('formatted paste to markdown (#386)', () => {
  it('converts the supported formats', () => {
    expect(
      convert(
        '<p><b>a</b> <strong>b</strong> <span style="font-weight:700">c</span> <i>d</i> <em>e</em> <s>f</s> <del>g</del> <strike>h</strike> <code>i</code></p>',
      ),
    ).toBe('*a* *b* *c* _d_ _e_ ~f~ ~g~ ~h~ `i`');
  });

  it('keeps lists and http links', () => {
    expect(
      convert(
        '<ul><li>eins</li><li><a href="https://example.org/x">zwei</a></li></ul><ol start="3"><li>drei</li><li>vier</li></ol>',
      ),
    ).toBe('- eins\n- [zwei](https://example.org/x)\n3. drei\n4. vier');
  });

  it('leaves bare, unsafe and self-named links as text', () => {
    expect(convert('<a href="javascript:alert(1)">x</a> <b>y</b>')).toBe(
      'x *y*',
    );
    expect(
      convert(
        '<a href="https://example.org/">https://example.org/</a> <b>y</b>',
      ),
    ).toBe('https://example.org/ *y*');
  });

  it('moves surrounding spaces outside and works per line', () => {
    expect(convert('a<b> fett </b>b<br><b>x<br>y</b>')).toBe(
      'a *fett* b\n*x*\n*y*',
    );
  });

  it('drops markers the parser would show literally', () => {
    expect(convert('un<b>be</b>lievable und <i>gut</i>')).toBe(
      'unbelievable und _gut_',
    );
  });

  it('nests and merges formats', () => {
    expect(convert('<b><i>a</i></b> <b>b</b><b>c</b>')).toBe('*_a_* *bc*');
    expect(convert('<b>ab <i>cd</b> ef</i>')).toBe('*ab _cd_* _ef_');
  });

  it('turns unsupported blocks into plain lines', () => {
    expect(
      convert(
        '<h1><span style="font-weight:700">Titel</span></h1><table><tr><th>A</th><td>B</td></tr><tr><td>C</td><td>D</td></tr></table><blockquote>Zitat</blockquote><img src="x" alt="bild"><p><b>x</b></p>',
      ),
    ).toBe('Titel\nA B\nC D\nZitat\n*x*');
  });

  it('returns null when there is nothing to convert', () => {
    expect(convert('<p>nur Text</p><table><tr><td>a</td></tr></table>')).toBe(
      null,
    );
    expect(convert('<span style="white-space:pre">a *b*</span>')).toBe(null);
    expect(convert('<img src="https://example.org/a.png">')).toBe(null);
  });

  it('handles Google Docs', () => {
    expect(
      convert(
        '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:400;white-space:pre-wrap;">normal </span><span style="font-weight:700;white-space:pre-wrap;">fett </span><span style="font-style:italic;white-space:pre-wrap;">schräg</span></p><br><ul><li dir="ltr"><p dir="ltr" role="presentation"><span style="text-decoration:line-through;">alt</span></p></li></ul></b>',
      ),
    ).toBe('normal *fett* _schräg_\n\n- ~alt~');
  });

  it('handles Word lists and empty paragraphs', () => {
    expect(
      convert(
        `<html><head><style>p {color:red}</style></head><body><!--StartFragment--><p class=MsoNormal><b>Kopf</b><o:p></o:p></p><p class=MsoNormal><o:p>&nbsp;</o:p></p><p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>·<span>&nbsp;&nbsp; </span></span><![endif]>Punkt\neins</p><p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><![if !supportLists]><span style='mso-list:Ignore'>2.<span>&nbsp; </span></span><![endif]>zwei</p><!--EndFragment--></body></html>`,
      ),
    ).toBe('*Kopf*\n\n- Punkt eins\n2. zwei');
  });

  it('handles WhatsApp Web (pre-wrap line breaks)', () => {
    expect(
      convert(
        '<span style="white-space: pre-wrap;">Hallo <strong>du</strong>\nbis <em>gleich</em></span>',
      ),
    ).toBe('Hallo *du*\nbis _gleich_');
  });

  it('collapses web page whitespace and skips hidden content', () => {
    expect(
      convert(
        '<div>\n  <p>\n    Ein <b>Wort</b>\n  </p>\n  <script>x()</script><span style="display:none">weg</span>\n</div>',
      ),
    ).toBe('Ein *Wort*');
  });
});
