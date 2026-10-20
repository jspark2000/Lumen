import {test,expect,type Page} from "@playwright/test";
import type {AIRequest} from "../src/lib/types";

async function setup(page:Page, legacy=false){
  const requests:AIRequest[]=[];
  let expectedSource="";
  await page.route("**/api/codex/status",r=>r.fulfill({json:{installed:true,authenticated:true,message:"Test"}}));
  await page.route("**/api/codex/models",r=>r.fulfill({json:{models:[]}}));
  await page.route("**/api/codex",r=>{
    const request=r.request().postDataJSON() as AIRequest;requests.push(request);
    let answer="원문을 참고한 설명입니다.";
    if(request.mode==="translate"){
      const lines=request.pageText.split("\n");
      const index=lines.findIndex(line=>line.includes("dominant sequence transduction"));
      if(index<0) throw new Error("Expected source paragraph missing");
      expectedSource=lines.slice(index,index+3).join("\n");
      const marker=legacy ? "" : `<!-- LUMEN_SOURCE:${index+1}-${index+3} -->\n\n`;
      const next=legacy ? "" : `<!-- LUMEN_SOURCE:${index+4}-${index+5} -->\n\n`;
      answer=marker+"기존 모델은 순환 신경망을 사용합니다.\n\n"+next+"새 모델은 어텐션을 사용합니다.\n\n"+"스크롤할 수 있는 추가 문단입니다.\n\n".repeat(80);
    }
    return r.fulfill({contentType:"application/x-ndjson",body:JSON.stringify({type:"answer",text:answer})+"\n"+JSON.stringify({type:"done"})+"\n"});
  });
  await page.goto("/");
  await expect(page.getByRole("button",{name:"1페이지 번역",exact:true})).toBeEnabled();
  await page.getByRole("button",{name:"1페이지 번역",exact:true}).click();
  const article=page.locator('[data-translation-page="1"] .translation-paper');
  await expect(article).toContainText("기존 모델");
  await expect(page.locator('[data-translation-page="1"]').getByText("번역 완료",{exact:true})).toBeVisible();
  return {requests,article,source:()=>expectedSource};
}

async function selectParagraphs(page:Page,count=1){
  const article=page.locator('[data-translation-page="1"] .translation-paper');
  await article.locator(".markdown > p").first().scrollIntoViewIfNeeded();
  await article.evaluate((element,count)=>{
    const paragraphs=element.querySelectorAll(".markdown > p");
    const range=document.createRange();range.setStart(paragraphs[0],0);range.setEndAfter(paragraphs[count-1]);
    window.getSelection()!.removeAllRanges();window.getSelection()!.addRange(range);
    element.dispatchEvent(new PointerEvent("pointerup",{bubbles:true}));
  },count);
  await expect(page.getByRole("toolbar",{name:"선택한 문장 작업"})).toBeVisible();
}

test("translation drag offers only explain/chat and sends matched source on explanations and follow-ups",async({page})=>{
  const {requests,article,source}=await setup(page);
  const paragraph=article.locator(".markdown > p").first();
  await paragraph.scrollIntoViewIfNeeded();
  const rect=await paragraph.evaluate(element=>{
    const range=document.createRange();range.selectNodeContents(element);const r=range.getClientRects()[0];
    return {x:r.x,y:r.y,width:r.width,height:r.height};
  });
  await page.mouse.move(rect.x+1,rect.y+rect.height/2);await page.mouse.down();
  await page.mouse.move(rect.x+rect.width-1,rect.y+rect.height/2,{steps:12});await page.mouse.up();
  const toolbar=page.getByRole("toolbar",{name:"선택한 문장 작업"});
  await expect(toolbar).toBeVisible();await expect(toolbar.getByRole("button")).toHaveCount(2);
  await expect(toolbar.getByRole("button",{name:"질문하기",exact:true})).toBeVisible();
  await expect(toolbar.getByRole("button",{name:"번역",exact:true})).toHaveCount(0);
  await page.screenshot({path:"test-results/translation-selection/actions.png"});
  await toolbar.getByRole("button",{name:"쉬운 설명",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"선택한 문장",exact:true});
  await expect(dialog.locator(".explanation-answer")).toContainText("원문을 참고");
  expect(requests[1].selection).toContain("기존 모델");
  expect(requests[1].pageText).toContain(source());
  expect(requests[1].question).toContain("선택한 번역문");
  await dialog.getByText("대응 원문 보기",{exact:true}).click();
  await expect(dialog.locator("details")).toContainText(source());
  await page.screenshot({path:"test-results/translation-selection/source.png"});
  await dialog.getByRole("textbox").fill("이 방법의 한계는?");
  await dialog.getByRole("button",{name:"선택한 내용 질문 보내기"}).click();
  await expect.poll(()=>requests.length).toBe(3);
  expect(requests[2].pageText).toContain(source());expect(requests[2].question).toContain("이 방법의 한계는?");
  expect(requests[2].history!.length).toBeGreaterThanOrEqual(2);
});

test("question-only selection, multiple source blocks, scroll dismissal, and saved mappings",async({page})=>{
  const {requests,source}=await setup(page);
  await selectParagraphs(page,2);
  await page.getByRole("toolbar").getByRole("button",{name:"질문하기",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"선택한 문장",exact:true});
  await expect(dialog).toBeVisible();expect(requests).toHaveLength(1);
  await dialog.getByRole("textbox").fill("두 방법의 차이는?");
  await dialog.getByRole("button",{name:"선택한 내용 질문 보내기"}).click();
  await expect.poll(()=>requests.length).toBe(2);
  expect(requests[1].selection).toContain("새 모델");expect(requests[1].pageText).toContain(source());
  await expect(dialog.locator(".explanation-answer")).toContainText("원문을 참고");
  await dialog.getByRole("button",{name:"모달 닫기",exact:true}).click();
  await selectParagraphs(page);
  await page.locator('[data-translation-page="1"] .translation-scroll').evaluate(el=>{el.scrollTop+=100;});
  await expect(page.getByRole("toolbar")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button",{name:"1페이지 번역",exact:true})).toBeEnabled();
  await page.getByRole("button",{name:"1페이지 번역",exact:true}).click();
  await selectParagraphs(page);
  await page.getByRole("toolbar").getByRole("button",{name:"쉬운 설명",exact:true}).click();
  await expect.poll(()=>requests.length).toBe(3);
  expect(requests[2].pageText).toContain(source());
});

test("unmapped translations still offer two actions without inventing an exact source match",async({page})=>{
  const {requests}=await setup(page,true);
  await selectParagraphs(page);
  await page.getByRole("toolbar").getByRole("button",{name:"쉬운 설명",exact:true}).click();
  await expect(page.getByText("원문 줄 연결이 없는 번역입니다. 다시 번역하면 원문과 연결됩니다.",{exact:true})).toBeVisible();
  await expect.poll(()=>requests.length).toBe(2);
  expect(requests[1].question).toContain("정확한 원문 줄 연결이 없는");
  expect(requests[1].pageText).toContain("dominant sequence transduction");
});
