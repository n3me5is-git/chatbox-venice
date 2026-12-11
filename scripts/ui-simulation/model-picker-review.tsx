import { Button, Group, Stack } from '@mantine/core'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import fixture from '../../test/fixtures/venice/catalog-2026-11-08.json'
import type { MediaCatalogItem } from '../../src/shared/providers/definitions/models/venice/media'
import { AdaptiveModal } from '../../src/renderer/components/common/AdaptiveModal'
import { ImageModelSelect } from '../../src/renderer/components/ImageModelSelect'
import { VeniceStudio } from '../../src/renderer/components/venice/VeniceStudio'
import { MobileModelDrawer } from '../../src/renderer/routes/image-creator/-components/MobileDrawers'
import { videoWorkflows } from '../../src/shared/providers/definitions/models/venice/media-capabilities'
import { SidebarTools } from '../../src/renderer/components/layout/SidebarTools'
import { ModelRow } from '../../src/renderer/components/ModelSelectorV2/ModelRow'
import ModelSelectorV2 from '../../src/renderer/components/ModelSelectorV2'
import { veniceCredentialRevision } from '../../src/renderer/packages/venice/models'
import { settingsStore } from '../../src/renderer/stores/settingsStore'
import { ReferenceModelControl } from '../../src/renderer/components/venice/ReferenceModelControl'
import { useReferenceModelSelection } from '../../src/renderer/hooks/useReferenceModelSelection'
import { acceptsImageReferences } from '../../src/shared/providers/definitions/models/venice/image-reference-model'
import { ImageComposerModelPicker } from '../../src/renderer/routes/image-creator/-components/ImageComposerModelPicker'
import { ImageReferenceNotice } from '../../src/renderer/routes/image-creator/-components/ImageReferenceNotice'
import { resolveReferenceSelection } from '../../src/renderer/routes/image-creator/-components/reference-selection'
import { NegativePromptField } from '../../src/renderer/components/venice/NegativePromptField'
import ReasoningControlButton from '../../src/renderer/components/InputBox/ReasoningControlButton'
import { AppProviders } from '../../src/renderer/components/AppProviders'
import { getReasoningProviderOptions } from '../../src/shared/utils/reasoning-control'
import type { ProviderModelInfo, ProviderOptions } from '../../src/shared/types'
const referenceRows=[{modelId:'reference-choice',displayName:'Private source model',vendorMetadata:{veniceType:'image',privacy:'private',pricing:{generation:{usd:0.02}}},capabilities:{aspectRatio:null,inputReferences:null}},{modelId:'reference-choice-edit',displayName:'Anonymized reference editor',vendorMetadata:{veniceType:'inpaint',privacy:'anonymized',constraints:{maxInputImages:3},pricing:{inpaint:{usd:0.04}}},capabilities:{aspectRatio:null,inputReferences:{min:1,max:3}}}]
const unifiedReferences = [{ providerId: 'venice', label: 'Venice', models: [
  referenceRows[0],
  { ...referenceRows[1], displayName: 'Private family variant', vendorMetadata: { veniceType: 'inpaint', privacy: 'private', constraints: { maxInputImages: 2 }, pricing: { inpaint: { usd: 0.02 } } }, capabilities: { aspectRatio: null, inputReferences: { min: 1, max: 2 } } },
  ...Array.from({ length: 24 }, (_, index) => ({ ...referenceRows[1], modelId: `other-${index}-edit`, displayName: `Other compatible model ${index + 1}` })),
] }]

function UnifiedReferenceFixture() {
  const [preferred, setPreferred] = useState({ provider: 'venice', model: 'reference-choice' })
  const [count, setCount] = useState(0)
  const [confirmed, setConfirmed] = useState<string>()
  const [negative, setNegative] = useState('')
  const { selection, groups, review, requiresReference } = resolveReferenceSelection(unifiedReferences, preferred, count)
  const pending = review && review.key !== confirmed ? review : undefined
  return <Stack p="sm" data-unified-reference-test>
    <Group>
      <Button onClick={() => { setCount(1); setPreferred({ provider: 'venice', model: 'reference-choice' }); setConfirmed(undefined) }}>Attach a fixture image</Button>
      <Button onClick={() => setCount(3)}>Attach two more fixture images</Button>
      <Button onClick={() => { setCount(0); setConfirmed(undefined) }}>Remove fixture images</Button>
    </Group>
    {pending && <ImageReferenceNotice review={pending} onConfirm={() => setConfirmed(pending.key)} />}
    <Group wrap="wrap">
      <ImageComposerModelPicker groups={groups} selection={selection} onSelect={(provider, model) => setPreferred({ provider, model })} />
      <Button disabled={!selection || requiresReference || !!pending}>Generate fixture image</Button>
    </Group>
    {selection?.model === 'reference-choice' && <NegativePromptField value={negative} onChange={setNegative} />}
  </Stack>
}
function ReferenceChoiceFixture(){
 const [id,setId]=useState('reference-choice'),[automatic,setAutomatic]=useState(true),[picker,setPicker]=useState(false)
 const selection=useReferenceModelSelection({models:referenceRows,selectedId:id,count:1,automatic,onSelect:setId})
 const manual=(next:string)=>{setAutomatic(false);setId(next)}
 ;(window as any).__referenceChoice={id,automatic,compatible:selection.compatible}
 return <>
   <ReferenceModelControl model={referenceRows.find(row=>row.modelId===id)} count={1} automatic={automatic} onAutomaticChange={setAutomatic} compatible={selection.compatible} privacyChange={selection.privacyChange} onChoose={()=>setPicker(true)}/>
   <Button disabled={!selection.compatible} onClick={()=>{(window as any).__referenceFixtureGenerated=((window as any).__referenceFixtureGenerated||0)+1}}>Generate reference fixture</Button>
   <Button onClick={()=>manual('reference-choice')}>Select base model manually</Button>
   <MobileModelDrawer open={picker} onOpenChange={setPicker} modelGroups={[{providerId:'venice',label:'Venice',models:referenceRows.filter(row=>acceptsImageReferences(row,1))}]} selectedProvider="venice" selectedModel={id} onSelect={(_provider,next)=>manual(next)}/>
 </>
}
const tallModelConstraints = Object.fromEntries(Array.from({ length: 60 }, (_, row) => ['limit_' + row, row]))
const images = fixture.models.filter(model => ['image','inpaint'].includes(model.type)).map((model, index, entries) => ({
  modelId: model.id,
  displayName: model.model_spec.name || model.id,
  description: index === 0 ? 'Image model with a full catalog card' : undefined,
  vendorMetadata: {
    ...model.model_spec,
    veniceType: model.type,
    ...((index === 0 || index === entries.length - 1) && { constraints: { ...model.model_spec.constraints, ...tallModelConstraints } }),
  },
}))
const groups = [{ providerId: 'venice', label: 'Venice', models: images }]
const allGroups=[...groups,...['OpenAI','OpenAI Sub Unofficial','Custom image provider'].map((label,index)=>({providerId:'fixture-'+index,label,isCustom:true,models:Array.from({length:85},(_,n)=>({modelId:'provider-'+index+'-image-'+n,displayName:label+' image '+n}))}))]
const videos = (fixture.models.filter(model => model.type === 'video') as MediaCatalogItem[]).map(model =>
  model.id.startsWith('seedance-2-0-') ? {
    ...model,
    model_spec: { ...model.model_spec, constraints: { ...model.model_spec?.constraints, ...tallModelConstraints } },
  } : model,
)
const service = {
  list: async () => [], subscribe: () => () => {}, cachedCatalog: async () => videos, catalog: async () => videos,
  start: async () => { throw Error('No generation is authorized by this UI test') }, isActive: () => false,
}
const localModel: ProviderModelInfo = { modelId: 'local-reasoner', type: 'chat', apiStyle: 'openai', capabilities: ['reasoning'] }

function LocalReasoningFixture() {
  const [options, setOptions] = useState<ProviderOptions>()
  return <Group data-local-reasoning-fixture>
    <ReasoningControlButton provider="local-fixture" model={localModel} providerOptions={options} iconSize={22}
      onChange={level => setOptions(previous => getReasoningProviderOptions('local-fixture', localModel, level, previous))} />
  </Group>
}

function ChatDetailsFixture() {
  const query = useQueryClient()
  const [previous, setPrevious] = useState<Pick<ReturnType<typeof settingsStore.getState>, 'providers' | 'hideChatboxProviders'>>()
  const start = () => {
    const state = settingsStore.getState()
    setPrevious({ providers: state.providers, hideChatboxProviders: state.hideChatboxProviders })
    const apiHost = location.origin + '/model-details-fixture', apiKey = 'SYNTHETIC-NOT-A-KEY'
    const models = ['Selected chat fixture', ...Array.from({ length: 40 }, (_, i) => 'Chat fixture ' + (i + 1)), 'Other chat fixture'].map((nickname, index) => ({
      modelId: 'modal-fixture-' + index, type: 'chat' as const, nickname,
      vendorMetadata: {
        privacy: 'private', veniceType: 'text', capabilities: { supportsReasoning: true },
        constraints: tallModelConstraints,
      },
    }))
    query.setQueryData(['venice-models', apiHost, veniceCredentialRevision(apiHost, apiKey), undefined], models)
    state.setSettings({ providers: { ...state.providers, venice: { apiKey, apiHost, models } }, hideChatboxProviders: true })
  }
  const stop = () => {
    if (previous) settingsStore.getState().setSettings(previous)
    setPrevious(undefined)
  }
  if (!previous) return <Button m="sm" onClick={start}>Test chat model details</Button>
  return <Group m="sm">
    <AppProviders><LocalReasoningFixture /></AppProviders>
    <ModelSelectorV2 selectedProviderId="venice" selectedModelId="modal-fixture-0" onSelect={() => { (window as any).__detailFixtureSelected = true }}>
      <Button>Open chat model picker</Button>
    </ModelSelectorV2>
    <Button onClick={stop}>Close chat model fixture</Button>
  </Group>
}
export function ModelPickerReviewSimulation() {
  const [imagesOpen, setImagesOpen] = useState(false), [studio, setStudio] = useState(false)
  const [selected, setSelected] = useState(images[0].modelId)
  const [allOpen,setAllOpen]=useState(false)
  const [toolsRevision,setToolsRevision]=useState(0)
  const [referenceOpen,setReferenceOpen]=useState(false)
  const [unifiedOpen, setUnifiedOpen] = useState(false)
  const pick = (provider: string, model: string) => { setSelected(model); (window as any).__longImageSelection = model;(window as any).__nativeImageSelection={provider,model} }
  ;(window as any).__pickerFixture = { imageIds: images.map(row => row.modelId), videoIds: videos.map(row => row.id),workflows:Object.fromEntries(['text','image','references','edit'].map(workflow=>[workflow,videos.filter(model=>videoWorkflows(model).includes(workflow as any)).map(model=>model.id)])) }
  return <>
    <ChatDetailsFixture />
    {[true,false].map(mobile=><div key={String(mobile)} data-chat-price-review data-row-kind={mobile?'mobile':'desktop'} style={{width:mobile?260:380,maxWidth:'calc(100vw - 16px)',margin:8}}><ModelRow detail={{providerId:'venice',providerName:'Venice',modelId:'text-price-review',name:'Long chat model name for pricing review · DeepSeek Private Reasoning Model With A Complete Name'}} providerModel={{modelId:'text-price-review',type:'chat',capabilities:['vision','reasoning','tool_use'],vendorMetadata:{privacy:'private',uncensored:true,pricing:{input:{usd:0.4},output:{usd:1.8}}}}} selected={false} favorited={false} mobile={mobile} onSelect={()=>{(window as any).__textModelSelected=true}} onFavorite={()=>{(window as any).__textModelFavorited=true}} onShowDetail={()=>{(window as any).__textModelDetails=true}}/></div>)}
    <div data-sidebar-tools-review style={{height:420,width:280,maxWidth:'calc(100vw - 16px)',margin:8,display:'flex',flexDirection:'column',border:'1px solid #aaa'}}>
      <SidebarTools key={toolsRevision}>{['Image creation tool','Media library tool','Collaboration tool','Agents tool','Venice Studio tool','Copilots tool'].map(label=><Button key={label} variant="subtle" mih={36}>{label}</Button>)}</SidebarTools>
      <div data-sidebar-chat-space style={{flex:1,minHeight:0,overflowY:'auto'}}>Projects and conversations</div>
    </div>
    <Button m="sm" onClick={()=>setToolsRevision(value=>value+1)}>Remount tools group</Button>
    <Button m="sm" onClick={() => setImagesOpen(true)}>Test long image model list</Button>
    <Button m="sm" onClick={() => setStudio(true)}>Test long Studio model list</Button>
    <Button m="sm" onClick={()=>setAllOpen(true)}>Test all image providers</Button>
    <Button m="sm" onClick={()=>setReferenceOpen(true)}>Test explicit reference choice</Button>
    <Button m="sm" onClick={() => setUnifiedOpen(open => !open)}>{unifiedOpen ? 'Close unified image composer' : 'Test unified image composer'}</Button>
    {unifiedOpen && <UnifiedReferenceFixture />}
    <AdaptiveModal opened={referenceOpen} onClose={()=>setReferenceOpen(false)} title="Reference privacy choice" size="lg">{referenceOpen&&<ReferenceChoiceFixture/>}<Button onClick={()=>setReferenceOpen(false)}>Close reference choice</Button></AdaptiveModal>
    <ImageModelSelect modelGroups={groups} onSelect={pick}><span>Test desktop image model list</span></ImageModelSelect>
    <MobileModelDrawer open={imagesOpen} onOpenChange={setImagesOpen} modelGroups={groups} selectedModel={selected} selectedProvider="venice" onSelect={pick}/>
    <MobileModelDrawer open={allOpen} onOpenChange={setAllOpen} modelGroups={allGroups} selectedModel={selected} selectedProvider="venice" onSelect={pick}/>
    <AdaptiveModal opened={studio} onClose={() => setStudio(false)} title="Long Studio catalog regression" size="lg">
      <VeniceStudio service={service as any} initialKind="video" options={{videoEnabled:true,showOtherModels:true}}/>
      <Button onClick={() => setStudio(false)}>Close Studio model test</Button>
    </AdaptiveModal>
  </>
}
