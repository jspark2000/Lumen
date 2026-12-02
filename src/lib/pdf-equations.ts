import type { PageTextBox } from "./page-layout";
import type { PageViewport } from "./pdf-analysis";
import type { Equation, PageLayout, Rect } from "./types";

type Box = { text: string; x: number; y: number; width: number; height: number; order: number };
type Block = { items: Box[]; top: number; bottom: number; lane: number; minTop?: number; maxBottom?: number };
const operators = /[=∝∑∏∫√∇≈≠≤≥↦]/u;
const mathSymbols = /[=∝∑∏∫√∇≈≠≤≥↦∼α-ωΑ-Ω+−|]/u;
const words = (text: string) => text.match(/\b[a-zA-Z]{3,}\b/g)?.length || 0;
const clean = (text: string) => [...text].filter(c=>c.charCodeAt(0)>=32 || c==="\n" || c==="\t").join("");
// PDF.js may merge a right-hand label into the preceding script ("2], (2)").
const equationNumber = (text: string) => /(?:^|\s)\(([A-Z]?\d+(?:\.\d+)*[a-z]?)\)$/i.exec(text.trim())?.[1];

// Display math is separated vertically from prose. Cluster its text fragments
// before classifying it so fractions, scripts and aligned rows stay together.
// Figures/captions are excluded after their drawing bounds have been resolved.
export function detectPageEquations(
  page: number,
  viewport: Pick<PageViewport, "width" | "height">,
  lines: PageTextBox[],
  layout: PageLayout,
  excluded: Rect[] = [],
): Equation[] {
  const boxes: Box[] = lines.flatMap((line, order) => {
    if (!line.text.trim() || line.y < 0.055 || line.y + line.height > 0.96 ||
      excluded.some(r => Math.min(r.x+r.width,line.x+line.width)>Math.max(r.x,line.x) &&
        Math.min(r.y+r.height,line.y+line.height)-Math.max(r.y,line.y)>line.height*0.3)) return [];
    return [{text:line.text,x:line.x*viewport.width,y:line.y*viewport.height,
      width:line.width*viewport.width,height:line.height*viewport.height,order}];
  });
  const proseHeights = boxes.filter(b=>words(b.text)>=5).map(b=>b.height).sort((a,b)=>a-b);
  const bodyHeight = proseHeights[Math.floor(proseHeights.length/2)] || 10;
  const blocks: Block[] = [];
  for (const lane of layout.columns === 2 ? [0,1,2] : [0]) {
    const members = boxes.filter(b => {
      if (layout.columns !== 2) return true;
      const center = viewport.width*0.5;
      return lane === 2 ? b.x<center-10 && b.x+b.width>center+10
        : lane === 0 ? b.x+b.width<=center+10 : b.x>=center-10;
    }).sort((a,b)=>a.y-b.y);
    let block: Block | undefined;
    for (const item of members) {
      if (!block || item.y > block.bottom + bodyHeight*0.38) {
        block = {items:[],top:item.y,bottom:item.y+item.height,lane};
        blocks.push(block);
      }
      block.items.push(item);
      block.bottom = Math.max(block.bottom,item.y+item.height);
    }
  }
  const numberedBlocks = blocks.flatMap(block => {
    const labels = block.items.filter(b=>equationNumber(b.text)).sort((a,b)=>a.y-b.y);
    if (labels.length < 2) return [block];
    const centers = labels.map(label=>label.y+label.height/2);
    return labels.flatMap((label,index) => {
      const members = block.items.filter(item => {
        const center = item.y+item.height/2;
        let nearest = 0;
        for (let i=1;i<labels.length;i++)
          if (Math.abs(center-centers[i])<Math.abs(center-centers[nearest])) nearest=i;
        return nearest===index;
      });
      // Large math fonts can report an em box taller than the painted glyph.
      // Keep neighboring numbered rows from capturing each other's scripts.
      return members.length ? [{items:members,lane:block.lane,
        top:Math.min(...members.map(b=>b.y)),bottom:Math.max(...members.map(b=>b.y+b.height)),
        minTop:index ? (centers[index-1]+centers[index])/2 : undefined,
        maxBottom:index<labels.length-1 ? (centers[index]+centers[index+1])/2 : undefined}] : [];
    });
  });
  // Keep math continuation rows before requiring an operator: expectations,
  // norms, and subsequent aligned rows need not contain an equals sign.
  const candidates = numberedBlocks.filter(block => {
    block.items = block.items.filter(b=>!/^(then|where|and|or|with|for)[.,:]?$/i.test(b.text.trim()));
    // Tall brackets can touch the paragraph above a numbered display.
    // Trim prose outside the formula only when a detached right-hand tag
    // anchors it and a separate line supplies the mathematical operator.
    const tag = block.items.find(b => /^\([A-Z]?\d+(?:\.\d+)*[a-z]?\)$/i.test(b.text.trim()));
    const math = block.items.filter(b => operators.test(b.text) && words(b.text) < 4);
    if (tag && math.some(b => b.x + b.width <= tag.x)) {
      const top = Math.min(tag.y, ...math.map(b => b.y));
      const bottom = Math.max(tag.y + tag.height, ...math.map(b => b.y + b.height));
      block.items = block.items.filter(b => words(b.text) < 4 || (b.y < bottom && b.y + b.height > top));
    }
    if (!block.items.length) return false;
    block.top = Math.min(...block.items.map(b=>b.y));
    block.bottom = Math.max(...block.items.map(b=>b.y+b.height));
    const text = clean(block.items.map(b=>b.text).join(" "));
    return (operators.test(text) || mathSymbols.test(text) || block.items.every(b=>b.height<bodyHeight*0.85)) && words(text)<9 &&
      !block.items.some(b=>words(clean(b.text))>=5) &&
      block.items.some(b=>!/^\([A-Z]?\d+(?:\.\d+)*[a-z]?\)$/i.test(b.text.trim()) && b.width>5);
  }).sort((a,b)=>a.lane-b.lane || a.top-b.top);
  // Join within each column so an equation in the other column cannot interrupt it.
  const joined: Block[] = [];
  for (const block of candidates) {
    const previous = joined.at(-1);
    const numbered = (b: Block) => b.items.some(x=>equationNumber(x.text));
    const gap = previous ? block.top-previous.bottom : Infinity;
    if (previous && block.lane===previous.lane && gap>=0 && gap<bodyHeight*1.4 &&
      !(numbered(previous) && numbered(block)) &&
      !numberedBlocks.some(b=>b!==block && b!==previous && b.lane===block.lane && b.top>previous.bottom && b.bottom<block.top)) {
      previous.items.push(...block.items);
      previous.bottom = block.bottom;
    } else joined.push({...block,items:[...block.items]});
  }
  return joined.filter(block => {
    const text = clean(block.items.map(b=>b.text).join(" "));
    return operators.test(text) || (block.items.some(b=>equationNumber(b.text)) && mathSymbols.test(text));
  }).sort((a,b)=>a.top-b.top).map((block,index) => {
    const number = block.items.map(b=>equationNumber(b.text)).find(Boolean);
    const left = Math.max(0,Math.min(...block.items.map(b=>b.x))-5);
    const top = Math.max(0,block.top-5,block.minTop ?? 0);
    const right = Math.min(viewport.width,Math.max(...block.items.map(b=>b.x+b.width))+5);
    const bottom = Math.min(viewport.height,block.bottom+5,block.maxBottom ?? viewport.height);
    return {id:`${page}-equation-${index+1}`,kind:"equation",page,number,
      label:number ? `수식 (${number})` : `수식 ${page}-${index+1}`,
      text:clean([...block.items].sort((a,b)=>a.order-b.order).map(b=>b.text).join("\n")).trim(),
      rect:{x:left/viewport.width,y:top/viewport.height,width:(right-left)/viewport.width,height:(bottom-top)/viewport.height}};
  });
}
