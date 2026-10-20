import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {getDocument, OPS} from "pdfjs-dist/legacy/build/pdf.mjs";
import {detectPageEquations} from "../src/lib/pdf-equations";
import {extractPaper} from "../src/lib/pdf-data";
import type {PageTextBox} from "../src/lib/page-layout";
const viewport = {width:600,height:800};
const layout = {content:{x:0.1,y:0.1,width:0.8,height:0.8},columns:1 as const,hasTitle:false};
const line = (text:string,x:number,y:number,width:number,height=10): PageTextBox =>
  ({text,x:x/600,y:y/800,width:width/600,height:height/800});

test("display equations include fractions and scripts while surrounding prose stays out",()=>{
  const equations=detectPageEquations(3,viewport,[
    line("This paragraph defines the model and its sequence distribution.",60,80,470),
    line("The full expression is shown below for the structural ensemble.",60,91,470),
    line("E(S) =",240,129,40),line("1",288,122,5),line("K",285,137,9),
    line("∑",305,121,15,20),line("k=1",305,147,15,7),line("E_k(S)",325,129,30),
    line("Here we explain each term in the energy expression for the ensemble.",60,168,470),
  ],layout);
  assert.equal(equations.length,1);
  const eq=equations[0];
  assert.equal(eq.number,undefined);
  assert.equal(eq.label,"수식 3-1");
  assert.ok(eq.rect.y*800<=121 && (eq.rect.y+eq.rect.height)*800>=154);
  assert.ok(eq.rect.y*800>101 && (eq.rect.y+eq.rect.height)*800<168);
});

test("inline equations and equations within visual/caption regions are excluded",()=>{
  const equations=detectPageEquations(1,viewport,[
    line("We compute the loss L = x + y from the model output in each step.",60,100,470),
    line("The result uses the parameters described in the previous section.",60,111,470),
    line("O(n) = n",300,200,90),line("(1)",510,200,18),
  ],layout,[{x:0.4,y:0.23,width:0.5,height:0.06}]);
  assert.deepEqual(equations,[]);
});

test("adjacent numbered equations stay separate and a neighboring column's prose does not hide a formula",()=>{
  const equations=detectPageEquations(2,viewport,[
    line("L = x + y",70,150,130),line("(1)",260,150,18),
    line("L = x - y",70,165,130),line("(2)",260,165,18),
    line("The other column contains prose describing the experimental setup.",320,145,230),
    line("This paragraph continues alongside the independent formula column.",320,156,230),
  ],{...layout,columns:2});
  assert.deepEqual(equations.map(e=>e.number),["1","2"]);
  assert.ok(equations.every(e=>e.rect.x+e.rect.width<0.5));
});

test("number labels split connected derivation rows without dropping scripts",()=>{
  const equations=detectPageEquations(14,viewport,[
    line("L = x + y",180,150,150),line("(2)",490,150,18),
    line("i=1",240,159,18,7),
    line("= z + w",180,169,150),line("(3)",490,169,18),
    line("k=1",240,179,18,7),
  ],layout);
  assert.deepEqual(equations.map(e=>e.number),["2","3"]);
  assert.ok(equations[0].text.includes("i=1"));
  assert.ok(!equations[0].text.includes("k=1"));
  assert.ok(equations[1].text.includes("k=1"));
  assert.ok(equations[0].rect.y+equations[0].rect.height<=equations[1].rect.y);
});

test("real sample PDF detects numbered and unnumbered math without table complexity cells",async()=>{
  const task=getDocument({data:new Uint8Array(await readFile("public/attention-is-all-you-need.pdf")),useSystemFonts:true});
  try{
    const data=await extractPaper(await task.promise,"sample",()=>false,OPS);
    const equations=data!.pages.flatMap(p=>p.equations || []);
    assert.deepEqual(equations.map(e=>[e.page,e.number]),[[4,"1"],[5,undefined],[5,"2"],[6,undefined],[7,"3"]]);
    const attention=equations[0];
    assert.ok(attention.rect.y*792<=433.96 && (attention.rect.y+attention.rect.height)*792>=460.23);
    assert.ok((attention.rect.y+attention.rect.height)*792<469.97);
    assert.ok(equations[1].text.includes("where headi"));
    assert.ok(equations[3].text.includes("cos"));
  }finally{await task.destroy();}
});

test("protein paper: numbered expectations and all rows of equations 4 and 7 are retained",async()=>{
  const fixture=JSON.parse(await readFile("tests/fixtures/protein-equations.json","utf8"));
  const equations=fixture.pages.flatMap((page: {number:number;viewport:typeof viewport;lines:PageTextBox[];layout:typeof layout})=>
    detectPageEquations(page.number,page.viewport,page.lines,page.layout));
  assert.deepEqual(equations.map((e: {number:string})=>e.number),["2","3","4","7","6"]);
  for(const [number,top,bottom,fragments] of [
    ["2",618.9,632.5,["Ey∼pdata","2], (2)"]],
    ["4",114.1,165.2,["Dθ(x; σ)","Eσ,y,n","(y − cskip"]],
    ["7",609.2,634.1,["L = L0","+ α3"]],
  ] as const){
    const eq=equations.find((e: {number:string})=>e.number===number)!;
    assert.ok(eq,`equation ${number} detected`);
    assert.ok(eq.rect.y*792<=top && (eq.rect.y+eq.rect.height)*792>=bottom,`equation ${number} covers every row`);
    assert.ok(eq.rect.y*792>=top-7 && (eq.rect.y+eq.rect.height)*792<=bottom+7,`equation ${number} excludes surrounding prose`);
    for(const fragment of fragments) assert.ok(eq.text.includes(fragment));
  }
});

test("continuation rows merge within their column despite an intervening equation in the other column",()=>{
  const equations=detectPageEquations(2,viewport,[
    line("L = α + β",70,150,130),
    line("+ γ + δ",80,170,100),line("(7)",270,170,18),
    line("E = x + y",350,160,130),line("(8)",530,160,18),
  ],{...layout,columns:2});
  assert.equal(equations.length,2);
  assert.ok(equations.find(e=>e.number==="7")?.text.includes("L = α"));
  assert.ok(equations.every(e=>e.rect.width<0.5));
});

test("isolated mathematical prose fragments and plain numbered text are not equations",()=>{
  assert.deepEqual(detectPageEquations(1,viewport,[
    line("+ α",150,130,20),line("Experiment results (2)",70,200,170),
    line("The following experiment includes a reference to equation (3)",60,260,470),
  ],layout),[]);
});
