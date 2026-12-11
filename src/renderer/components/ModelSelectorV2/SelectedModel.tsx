import { ActionIcon, Badge, Group, Stack, Text } from '@mantine/core'
import { IconInfoCircle } from '@tabler/icons-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveModal } from '../common/AdaptiveModal'
import { VeniceModelDetails } from '../venice/VeniceModelInfo'
import { VeniceModelBadges } from '../venice/VeniceModelBadges'
import { VeniceModelCost } from '../venice/VeniceModelCost'
import { DetailCard } from './DetailCard'
import type { DetailModel } from './types'
import { forkT as ft } from '@/i18n/fork'
import { MODEL_DETAILS_LAYER } from '@/theme/mantine-theme'

/** Pinned inside the picker, never an additional mobile composer control. */
export function SelectedModel({model,onDetails}:{model:DetailModel;onDetails:()=>void}) {
  useTranslation()
  return <Group data-selected-model p="xs" wrap="nowrap" gap="sm" style={{flexShrink:0,borderBottom:'1px solid var(--chatbox-border-primary)',background:'var(--chatbox-background-brand-secondary)'}}>
    <Stack gap={3} style={{flex:1,minWidth:0}}>
      <Group gap="xs"><Badge variant="light" size="xs">{ft('Currently selected')}</Badge><Text size="xs" c="dimmed">{model.providerName}</Text></Group>
      <Text size="sm" fw={600} style={{overflowWrap:'anywhere',whiteSpace:'normal'}}>{model.name}</Text>
      <Group gap={4}><VeniceModelBadges metadata={model.vendorMetadata} compact/>{model.providerId==='venice'&&<VeniceModelCost metadata={model.vendorMetadata} type="text"/>}</Group>
    </Stack>
    <ActionIcon size="lg" variant="subtle" aria-label={ft('Selected model details')} onClick={event=>{event.stopPropagation();onDetails()}}><IconInfoCircle size={20}/></ActionIcon>
  </Group>
}

export function ModelDetailsModal({model,onClose,upgradeLink,onUpgradeClick,vendorOnly=false}:{
  model:DetailModel|null
  onClose:()=>void
  upgradeLink?:string
  onUpgradeClick?:()=>void
  vendorOnly?:boolean
}) {
  useTranslation()
  const [showVendor, setShowVendor] = useState(false)
  const entry = model?.providerId === 'venice'
    ? { id: model.modelId, type: String(model.vendorMetadata?.veniceType || 'text'),
        model_spec: {...model.vendorMetadata, name: model.name, description: model.description} }
    : undefined
  return <>
    <AdaptiveModal opened={!!model && !vendorOnly} onClose={onClose} trapFocus={!showVendor}
      lockScroll={!showVendor} zIndex={MODEL_DETAILS_LAYER} title={ft('Model details')} size="md">
      {model && <DetailCard model={model} upgradeLink={upgradeLink} onUpgradeClick={onUpgradeClick}
        onShowVendorDetails={() => setShowVendor(true)} mobile />}
    </AdaptiveModal>
    <VeniceModelDetails model={vendorOnly || showVendor ? entry : undefined}
      onClose={vendorOnly ? onClose : () => setShowVendor(false)} zIndex={MODEL_DETAILS_LAYER + 1} />
  </>
}
