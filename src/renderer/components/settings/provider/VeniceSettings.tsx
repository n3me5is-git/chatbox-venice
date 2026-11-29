import { NegativePromptField } from '@/components/venice/NegativePromptField'
import { VeniceSettingSelect as Select } from '@/components/venice/VeniceSettingSelect'
import { E2EEToolSettings } from '@/components/venice/E2EEToolSettings'
import { SecureReceiptSettings } from '@/components/venice/SecureReceiptSettings'
import { effectiveTextPrivacy } from '@shared/providers/definitions/models/venice/privacy'
import { imageStudioCapabilities } from '@shared/providers/definitions/models/venice/studio-capabilities'
import { useTranslation } from 'react-i18next'
import { forkT as ft } from '@/i18n/fork'
import { VeniceBalance } from '@/components/venice/VeniceBalance'
import { VeniceProfiles } from './VeniceProfiles'
import { Accordion, Button, MultiSelect, NumberInput, SimpleGrid, Stack, Switch, Text, TextInput, Textarea } from '@mantine/core'
import { useEffect, useState } from 'react'
import { veniceMediaService } from '@/packages/venice/service'
import type { MediaCatalogItem } from '@shared/providers/definitions/models/venice/media'
import type { ProviderSettings } from '@shared/types'
import { useProviderSettings } from '@/stores/settingsStore'
import { VeniceModelOption,categoryLabels } from '@/components/venice/VeniceModelSelect'
import { mediaCategory,privacyLabels } from '@shared/providers/definitions/models/venice/media-capabilities'
type Options = NonNullable<ProviderSettings['venice']>
export function VeniceSearchSettings() {
  useTranslation()
  const { providerSettings, setProviderSettings } = useProviderSettings('venice')
  const options = providerSettings?.venice || {}
  const update = (value: Partial<Options>) => setProviderSettings({ venice: { ...options, ...value } })
  return <Stack gap="sm" p="sm">
    <Text size="sm" c="dimmed">{ft("Choose when to search the web for current information. You can select a different profile for each chat.")}</Text>
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      <Select comboboxProps={{withinPortal:false}} label={ft("When to search")} allowDeselect={false} value={options.webSearch ?? 'off'} data={[{ value: 'off', label: ft("Do not search") }, { value: 'auto', label: ft("When needed") }, { value: 'on', label: ft("For every message") }]} onChange={value => update({ webSearch: value as Options['webSearch'] })} />
      <Select comboboxProps={{withinPortal:false}} label={ft("Search engine")} allowDeselect={false} value={options.searchProvider ?? 'native'} data={[{ value: 'native', label: ft("Venice (built in)") }, { value: 'brave', label: 'Brave' }, { value: 'google', label: 'Google' }, { value: 'exa', label: 'Exa' }]} onChange={value => update({ searchProvider: value as Options['searchProvider'] })} />
    </SimpleGrid>
    <Switch label={ft('Expose separate search engines')} description={ft('Make Brave, Google and Exa available as separate named tools.')} checked={options.searchToolMode==='separate'} onChange={event=>update({searchToolMode:event.currentTarget.checked?'separate':'selected'})}/>
    <Text size="xs" c="dimmed">{ft('In every-message mode the selected engine searches first. Separate tools use Brave for that initial search when Venice integrated is selected.')}</Text>
    <Switch label={ft("Show source links")} checked={options.webCitations ?? true} onChange={e => update({ webCitations: e.currentTarget.checked })} />
    <Switch label={ft("Read web pages I share in chat")} checked={options.webScraping ?? false} onChange={e => update({ webScraping: e.currentTarget.checked })} />
    <Text size="xs" c="dimmed">{ft("Search uses Venice and may incur an extra cost. Automatic search depends on the selected model.")}</Text>
    <Accordion variant="default"><Accordion.Item value="advanced"><Accordion.Control>{ft("Advanced search options")}</Accordion.Control><Accordion.Panel><Stack gap="sm">
      <Switch label={ft("Also search X (compatible Grok models)")} checked={options.xSearch ?? false} onChange={e => update({ xSearch: e.currentTarget.checked })} />
      <Text size="xs" c="dimmed">{ft("When enabled, X search takes precedence over the selected search engine.")}</Text>
      <Switch label={ft("Use Venice default instructions")} checked={options.includeSystemPrompt ?? true} onChange={e => update({ includeSystemPrompt: e.currentTarget.checked })} />
    </Stack></Accordion.Panel></Accordion.Item></Accordion>
  </Stack>
}
export function VeniceNegativePrompt({model}:{model?:{modelId:string;vendorMetadata?:Record<string,unknown>}}) {
  useTranslation()
  const {providerSettings,setProviderSettings}=useProviderSettings('venice'),options=providerSettings?.venice||{},image=options.image||{}
  if(!model||!imageStudioCapabilities(model).negativePrompt)return null
  return <NegativePromptField value={image.negative_prompt || ''} onChange={value => setProviderSettings({ venice: { ...options, image: { ...image, negative_prompt: value || undefined } } })} />
}
export function VeniceTransparentBackground({ model }: { model?: { modelId: string; vendorMetadata?: Record<string, unknown> } }) {
  useTranslation()
  const { providerSettings, setProviderSettings } = useProviderSettings('venice')
  if (!model || !imageStudioCapabilities(model).transparentBackground) return null
  const options = providerSettings?.venice || {}
  const image = options.image || {}
  return <Switch label={ft('Transparent background')} description={ft('Requires PNG or WebP. JPEG switches this option off.')}
    checked={image.transparent_background ?? false} onChange={event => {
      const checked = event.currentTarget.checked
      setProviderSettings({ venice: { ...options, image: { ...image, transparent_background: checked,
        ...(checked && image.format === 'jpeg' ? { format: 'png' } : {}) } } })
    }} />
}

export function VeniceImageSettings({ model,showNegativePrompt=true, showTransparentBackground=true }: {
  model?: { modelId: string; vendorMetadata?: Record<string, unknown> }; showNegativePrompt?: boolean; showTransparentBackground?: boolean
} = {}) {
  useTranslation()
  const { providerSettings, setProviderSettings } = useProviderSettings('venice')
  const options = providerSettings?.venice || {}; const image = options.image || {}
  const controls = model ? imageStudioCapabilities(model) : undefined
  const update = (value: Partial<Options>) => setProviderSettings({ venice: { ...options, ...value } })
  const updateImage = (value: Partial<NonNullable<Options['image']>>) => update({ image: { ...image, ...value } })
  return <Accordion variant="contained" radius="md"><Accordion.Item value="venice-images"><Accordion.Control>{ft("Venice images")}</Accordion.Control><Accordion.Panel><Stack gap="sm">
    <Switch label={ft("Filter sensitive content")} checked={options.imageSafeMode ?? true} onChange={e => update({ imageSafeMode: e.currentTarget.checked })} />
    <Switch label={ft("Use web images as references")} checked={options.imageWebSearch ?? false} onChange={e => update({ imageWebSearch: e.currentTarget.checked })} />
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      <Select comboboxProps={{withinPortal:false}} label={ft("File format")} allowDeselect={false} value={image.format ?? 'png'} data={[{ value: 'png', label: 'PNG' }, { value: 'jpeg', label: 'JPEG' }, { value: 'webp', label: 'WebP' }]} onChange={value => updateImage({ format: value as 'png' | 'jpeg' | 'webp', ...(value === 'jpeg' ? { transparent_background: false } : {}) })} />
      <Select comboboxProps={{withinPortal:false}} label={ft("Resolution")} placeholder={ft("Recommended by the model")} clearable value={image.resolution ?? null} data={[{ value: '1K', label: 'Standard · 1K' }, { value: '2K', label: ft("High · 2K") }, { value: '4K', label: ft("Very high · 4K") }]} onChange={value => updateImage({ resolution: value || undefined })} />
      <Select comboboxProps={{withinPortal:false}} label={ft("Quality")} placeholder={ft("Recommended by the model")} clearable value={image.quality ?? null} data={[{ value: 'low', label: ft("Fast") }, { value: 'medium', label: ft("Balanced") }, { value: 'high', label: ft("Maximum") }]} onChange={value => updateImage({ quality: value as 'low' | 'medium' | 'high' || undefined })} />
    </SimpleGrid>
    <Text size="xs" c="dimmed">{ft("Available options and costs depend on the selected model. Images and history are saved on this device.")}</Text>
    {showTransparentBackground && <VeniceTransparentBackground model={model} />}
    <Accordion variant="default"><Accordion.Item value="advanced"><Accordion.Control>{ft("Advanced image options")}</Accordion.Control><Accordion.Panel><Stack gap="sm">
      {showNegativePrompt&&controls?.negativePrompt !== false && <Textarea label={ft("Elements to avoid")} placeholder={ft("For example: text, blur, background objects…")} value={image.negative_prompt ?? ''} onChange={e => updateImage({ negative_prompt: e.currentTarget.value || undefined })} />}
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <TextInput label={ft("Custom style")} value={image.style_preset ?? ''} onChange={e => updateImage({ style_preset: e.currentTarget.value || undefined })} />
        <NumberInput label={ft("Exact width (pixels)")} placeholder={ft("Automatic")} min={64} max={4096} step={64} value={image.width ?? ''} onChange={value => updateImage({ width: typeof value === 'number' ? value : undefined })} />
        <NumberInput label={ft("Exact height (pixels)")} placeholder={ft("Automatic")} min={64} max={4096} step={64} value={image.height ?? ''} onChange={value => updateImage({ height: typeof value === 'number' ? value : undefined })} />
        <NumberInput label={ft("Generation steps")} min={1} max={100} value={image.steps ?? ''} onChange={value => updateImage({ steps: typeof value === 'number' ? value : undefined })} />
        <NumberInput label={ft("Prompt guidance (CFG)")} min={0.1} max={20} step={0.5} value={image.cfg_scale ?? ''} onChange={value => updateImage({ cfg_scale: typeof value === 'number' ? value : undefined })} />
        <NumberInput label={ft("Reproducible variation (seed)")} min={-999999999} max={999999999} value={image.seed ?? ''} onChange={value => updateImage({ seed: typeof value === 'number' ? value : undefined })} />
      </SimpleGrid>
      <Text size="xs" c="dimmed">{ft("Choose exact dimensions or an aspect ratio in the generator toolbar.")}</Text>
      <Switch label={ft("Enhance the prompt automatically (may cost extra)")} checked={image.enhance_prompt ?? false} onChange={e => updateImage({ enhance_prompt: e.currentTarget.checked })} />
      {controls?.hideWatermark !== false && <Switch label={ft("Hide watermark")} checked={image.hide_watermark ?? false} onChange={e => updateImage({ hide_watermark: e.currentTarget.checked })} />}
      <Switch label={ft("Save prompt in image metadata")} checked={image.embed_exif_metadata ?? false} onChange={e => updateImage({ embed_exif_metadata: e.currentTarget.checked })} />
      <Text size="xs" c="dimmed">{ft("Anyone who receives the file can read its metadata. Prompt metadata stays off until you enable it.")}</Text>
    </Stack></Accordion.Panel></Accordion.Item></Accordion>
  </Stack></Accordion.Panel></Accordion.Item></Accordion>
}
export function VeniceModuleSettings() {
  useTranslation()
  const { providerSettings, setProviderSettings } = useProviderSettings('venice')
  const options = providerSettings?.venice || {}
  const update = (value: Partial<Options>) => setProviderSettings({ venice: { ...options, ...value } })
  return <Stack gap="sm" p="sm">
    <Switch label={ft("Enable Venice")} checked={options.enabled !== false} onChange={e => update({ enabled: e.currentTarget.checked })} />
    <Text size="xs" c="dimmed">{ft("When disabled, new requests are blocked and media waiting stops. Saved content stays on this device.")}</Text>
    <VeniceBalance />
    <Switch label={ft("Show other models from Venice")} description={ft("Include the current provider catalog even when only some models were selected. Privacy restrictions still apply.")} checked={options.showOtherModels === true} onChange={e => update({ showOtherModels: e.currentTarget.checked })} />
    <Select comboboxProps={{withinPortal:false}} label={ft("Privacy Only")} allowDeselect={false} value={options.privacyFilter || 'all'} data={[{ value: 'all', label: ft("All privacy levels") }, { value: 'private', label: ft("At least Private") }, { value: 'tee', label: ft("TEE or E2EE models only") }]} onChange={value => update({ privacyFilter: value as Options['privacyFilter'] })} />
    <Text size="sm" c="dimmed">{ft('These are provider defaults. Each Venice chat can follow them or save its own privacy configuration in Conversation Settings.')}</Text>
    <Select comboboxProps={{withinPortal:false}} label={ft("Secure text chat")} allowDeselect={false} value={options.textPrivacy || 'auto'} data={[{value:'auto',label:ft('Automatic: strongest available privacy')},{ value: 'standard', label: ft("Standard HTTPS") }, { value: 'tee', label: ft("Require TEE verification") }, { value: 'e2ee', label: ft("Require end-to-end encryption") }]} onChange={value => update({ textPrivacy: value as Options['textPrivacy'] })} />
    <Text size="xs" c="dimmed">{ft('Automatic privacy selects E2EE first, then TEE. Verification failures block the request; they never trigger an unencrypted fallback. Existing tool permissions still apply.')}</Text>
    <Text size="xs" c="dimmed">{ft('E2EE encrypts text on this device. Use client search tools for encrypted chats; native model search and multimodal input are unavailable. TEE alone allows Venice to read the prompt.')}</Text>
    {(options.textPrivacy==='e2ee'||(options.textPrivacy??'auto')==='auto')&&<E2EEToolSettings enabled={options.e2eeToolsEnabled??((options.textPrivacy??'auto')==='auto')} mode={options.e2eeToolMode||'encrypted-text'} onChange={(e2eeToolsEnabled,e2eeToolMode)=>update({e2eeToolsEnabled,e2eeToolMode})}/>}
    {(effectiveTextPrivacy(options)!=='standard'||(options.textPrivacy??'auto')==='auto')&&<SecureReceiptSettings enabled={options.secureReceiptCompatibility===true} onChange={secureReceiptCompatibility=>update({secureReceiptCompatibility})}/>}
    <Text size="xs" c="dimmed">{ft("Model attestation checks use a fresh nonce, model identity, debug-mode rejection and key binding. Model hardware verification relies on Venice. Separate NEAR gateway signatures use local Intel-chain verification; model software measurements and NVIDIA roots are not independently verified.")}</Text>
    <Text fw={600} mt="sm">{ft("What would you like to use?")}</Text>
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      <Switch label={ft("Voice and transcription")} disabled={options.enabled === false} checked={options.audioEnabled === true} onChange={e => update({ audioEnabled: e.currentTarget.checked })} />
      <Switch label="Video" disabled={options.enabled === false} checked={options.videoEnabled === true} onChange={e => update({ videoEnabled: e.currentTarget.checked })} />
      <Switch label={ft("Music and sound effects")} disabled={options.enabled === false} checked={options.musicEnabled === true} onChange={e => update({ musicEnabled: e.currentTarget.checked })} />
    </SimpleGrid>
    <Text size="xs" c="dimmed">{ft("Enabled modules are available in Venice Studio in the sidebar.")}</Text>
    <VeniceMediaModelSelection options={options} update={update} />
    <Switch label={ft("Internal Venice MCP: tools in Work mode chats")} disabled={options.enabled === false} checked={options.chatToolsEnabled !== false} onChange={e => update({ chatToolsEnabled: e.currentTarget.checked })} />
    <Switch label={ft('Allow direct Venice API requests in Work chats')}
      description={ft('Raw requests bypass Studio and use standard HTTPS. Each request requires your approval and may incur charges.')}
      disabled={options.enabled === false || options.chatToolsEnabled === false} checked={options.rawChatToolEnabled === true}
      onChange={event => update({ rawChatToolEnabled: event.currentTarget.checked })} />
    <Switch label={ft('Limit Venice tools to Venice models')} description={ft('When off, other providers can enable Venice tools separately in each Work chat. They start disabled there.')} checked={options.chatToolsVeniceOnly===true} onChange={event=>update({chatToolsVeniceOnly:event.currentTarget.checked})}/>
    <Text size="xs" c="dimmed">{ft("Generation approval is managed in the conversation settings panel.")}</Text>
    <VeniceProfiles />
  </Stack>
}
function VeniceMediaModelSelection({ options, update }: { options: Options; update: (value: Partial<Options>) => void }) {
  const [catalog, setCatalog] = useState<MediaCatalogItem[]>([])
  const [category,setCategory]=useState('all'),[privacy,setPrivacy]=useState('all')
  const media=catalog.filter(model=>['tts','asr','music','video'].includes(model.type))
  const visible=media.filter(model=>(category==='all'||mediaCategory(model)===category)&&(privacy==='all'||privacyLabels(model.model_spec).some(item=>privacy==='private'?item.label==='Private':privacy==='e2ee'?item.label==='E2EE capable':privacy==='tee'?item.label==='TEE available':privacy==='uncensored'?item.label==='Uncensored':item.label==='Anonymized')))
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  useEffect(() => { let live = true; void veniceMediaService.cachedCatalog().then(rows => { if (live) setCatalog(rows) }).catch(() => {}); return () => { live = false } }, [])
  return <Accordion><Accordion.Item value="media-models"><Accordion.Control>{ft("Models shown in Venice Studio")}</Accordion.Control><Accordion.Panel><Stack gap="sm">
    <Button variant="default" size="xs" loading={busy} disabled={options.enabled === false} onClick={async () => { setBusy(true); setError(''); try { setCatalog(await veniceMediaService.catalog()) } catch { setError(ft("Unable to load the Venice model catalog")) } finally { setBusy(false) } }}>{ft("Refresh models")}</Button>
    <SimpleGrid cols={{base:1,sm:2}}><Select comboboxProps={{withinPortal:false}} label={ft('Model type')} value={category} onChange={value=>setCategory(value||'all')} data={[{value:'all',label:ft('All types')},...Array.from(new Set(media.map(mediaCategory))).map(value=>({value,label:ft(categoryLabels[value]||value)}))]}/><Select comboboxProps={{withinPortal:false}} label={ft('Privacy and filters')} value={privacy} onChange={value=>setPrivacy(value||'all')} data={[{value:'all',label:ft('All privacy levels')},{value:'private',label:ft('Private')},{value:'anonymous',label:ft('Anonymized')},{value:'tee',label:ft('TEE available')},{value:'e2ee',label:ft('E2EE capable')},{value:'uncensored',label:ft('Uncensored')}]}/></SimpleGrid>
    <MultiSelect comboboxProps={{withinPortal:false}} maxDropdownHeight={320} label={ft("Selected audio and video models")} searchable clearable disabled={options.showOtherModels === true} value={options.mediaModelIds || []}
      data={media.map(model=>({value:model.id,label:model.model_spec?.name||model.id,disabled:!visible.includes(model)}))}
      filter={({options:rows,search})=>rows.filter(row=>'value'in row&&visible.some(model=>model.id===row.value)&&`${row.label} ${row.value}`.toLowerCase().includes(search.toLowerCase()))}
      renderOption={({option})=><VeniceModelOption model={media.find(model=>model.id===option.value)!}/>}
      onChange={mediaModelIds => update({ mediaModelIds })} />
    <Button variant="subtle" size="xs" onClick={() => update({ mediaModelIds: undefined })}>{ft("Use all available media models")}</Button>
    <Text size="xs" c="dimmed">{ft("Show other models from Venice temporarily includes the full catalog without changing your selection.")}</Text>
    {error && <Text size="xs" c="red">{error}</Text>}
  </Stack></Accordion.Panel></Accordion.Item></Accordion>
}
