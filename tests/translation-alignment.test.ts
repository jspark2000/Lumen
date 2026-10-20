import {test} from "node:test";
import assert from "node:assert/strict";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import Markdown from "../src/components/markdown";
import {alignedSourceText, numberedTranslationSource, stripSourceMarkers} from "../src/lib/translation-alignment";
import {copyTranslation} from "../src/lib/translation-visuals";

test("source IDs preserve blank lines and overlapping selected ranges resolve only actual source text",()=>{
  const source="First line\n\n[[LUMEN_VISUAL:1-figure-1]]\nSecond line\nThird line\nUnselected";
  assert.equal(numberedTranslationSource(source).split("\n")[3],"[L4] Second line");
  assert.equal(alignedSourceText(source,[{start:1,end:4},{start:4,end:5}]),"First line\n\nSecond line\nThird line");
  for(const ranges of [[],[{start:0,end:1}],[{start:4,end:2}],[{start:1,end:99}],[{start:NaN,end:2}]])
    assert.equal(alignedSourceText(source,ranges),undefined);
});

test("Markdown source comments attach only to the next block and never render as text or raw HTML",()=>{
  const translation={sourceLineCount:6,children:
    '<!-- LUMEN_SOURCE:2-3 -->\n\n번역 **문장**입니다.\n\n연결 없는 문장입니다.\n\n<!-- LUMEN_SOURCE:4-6 -->\n\n$$x^2$$\n\n<!-- LUMEN_SOURCE:7-8 -->\n\n범위가 잘못되었습니다.\n\n<script>alert(1)</script>'};
  const html=renderToStaticMarkup(createElement(Markdown,translation));
  assert.ok(html.includes('data-source-start="2" data-source-end="3"'));
  assert.ok(html.includes('data-source-start="4" data-source-end="6"'));
  assert.ok(html.includes('<p>연결 없는 문장입니다.</p>'));
  assert.ok(html.includes('<p>범위가 잘못되었습니다.</p>'));
  assert.ok(!html.includes('LUMEN_SOURCE') && !html.includes('<script>'));
  assert.ok(html.includes('katex'));
});

test("copy and streaming fallback omit alignment control comments",()=>{
  assert.equal(copyTranslation('<!-- LUMEN_SOURCE:1-2 -->\n\n본문\n\n[[LUMEN_VISUAL:1-figure-1]]'),'본문');
  assert.equal(stripSourceMarkers('본문\n<!-- LUMEN_SOURCE:1-'),'본문\n');
});
