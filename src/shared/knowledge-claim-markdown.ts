import type {KnowledgeClaim} from './knowledge-verification'
import {unified} from 'unified'
import remarkParse from 'remark-parse'
/** Project canonical claim offsets onto a single rendered Markdown segment. */
export function displayKnowledgeClaims(claims: readonly KnowledgeClaim[], offset: number, length: number, project = (at: number) => at) {
  return claims.map(claim => {
    const start = claim.start - offset
    const end = claim.end - offset
    if (offset < 0 || end <= 0 || end > length) return { ...claim, start: -1, end: -1 }
    return { ...claim, start: project(Math.max(0, start)), end: project(end) }
  })
}
const textValue=(node:any):string=>typeof node.value==='string'?node.value:(node.children||[]).map(textValue).join('')
/** UI-only annotations. Stored/signed Markdown and its answer hash are untouched. */
export function remarkKnowledgeClaims(options:{claims:readonly KnowledgeClaim[];offset:number;source?:string}){
 return(tree:any)=>{const badge=(index:number)=>({type:'link',url:'#knowledge-claim-'+index,data:{hProperties:{'data-knowledge-claim':String(index)}},children:[{type:'text',value:'◉'}]});const walk=(parent:any,insideLink=false)=>{if(!parent.children)return;const next:any[]=[];for(const child of parent.children){const start=(child.position?.start.offset??-1)+options.offset,end=(child.position?.end.offset??-1)+options.offset,hits=options.claims.map((claim,index)=>({claim,index})).filter(({claim})=>claim.end>start&&claim.end<=end);if(child.type==='text'&&!insideLink&&hits.length){let cursor=0;for(const {claim,index}of hits){let at=child.value.length===end-start?claim.end-start:child.value.length;if(options.source&&child.value.length!==end-start){const raw=options.source.slice(start-options.offset,end-options.offset),parser=()=>unified().use(remarkParse),whole=textValue(parser().parse(raw)),prefix=textValue(parser().parse(raw.slice(0,claim.end-start)));if(whole===child.value&&child.value.startsWith(prefix))at=prefix.length}if(at>cursor)next.push({...child,value:child.value.slice(cursor,at)});next.push(badge(index));cursor=at}if(cursor<child.value.length)next.push({...child,value:child.value.slice(cursor)});continue}walk(child,insideLink||child.type==='link');next.push(child);if(!insideLink&&['link','inlineCode','code','math','inlineMath','image','imageReference','html'].includes(child.type))for(const {index}of hits)next.push(badge(index))}parent.children=next};walk(tree)}
}
