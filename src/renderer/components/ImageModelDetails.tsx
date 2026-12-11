import { useTranslation } from 'react-i18next'
import type { ImageModelGroup } from '@/hooks/useImageModelGroups'
import type { ImageModelOption } from '@/packages/image-model-catalog'
import { useRef } from 'react'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { AdaptiveModal } from './common/AdaptiveModal'
import { VeniceModelDetails } from './venice/VeniceModelInfo'
import { DetailCard } from './ModelSelectorV2/DetailCard'
import type { DetailModel } from './ModelSelectorV2/types'

export function getImageModelDetail(group: ImageModelGroup, model: ImageModelOption): DetailModel {
  return {
    providerId: group.providerId,
    providerName: group.label,
    modelId: model.modelId,
    name: model.displayName,
    description: model.description?.trim() || undefined,
    type: 'image',
    vendorMetadata: model.vendorMetadata,
  }
}

export function ImageModelDetailDrawer({
  model,
  onClose,
  onRestoreFocus,
}: {
  model: DetailModel | null
  onClose: () => void
  onRestoreFocus: () => void
}) {
  const { t } = useTranslation()
  const mobile = useIsSmallScreen()
  const venice = model?.providerId === 'venice'
  // Keep the content during exit so the original trigger can receive focus after the sheet closes.
  const lastModel = useRef(model)
  if (model) lastModel.current = model
  const veniceModel=model?{ id: model.modelId, type: String(model.vendorMetadata?.veniceType || 'image'), model_spec: { ...model.vendorMetadata, name: model.name, description: model.description } }:undefined
  if (venice && !mobile) return <VeniceModelDetails model={veniceModel} onClose={onClose}/>
  if (!mobile) return <AdaptiveModal opened={!!model} onClose={onClose} title={t('Model details')} size="sm">{model && <DetailCard model={model} onClose={onClose} mobile/>}</AdaptiveModal>
  const active = model ?? lastModel.current
  const isVenice = active?.providerId === 'venice'
  const entry = active && { id: active.modelId, type: String(active.vendorMetadata?.veniceType || 'image'),
    model_spec: { ...active.vendorMetadata, name: active.name, description: active.description } }
  return (
    <AdaptiveModal opened={!!model} onClose={onClose} onExitTransitionEnd={onRestoreFocus}
      title={isVenice ? active?.name : t('Model details')} mobileHeight={isVenice ? '90dvh' : undefined}
      returnFocus={false} withCloseButton={isVenice === true}>
      {isVenice ? <VeniceModelDetails model={entry ?? undefined} onClose={onClose} inline />
        : active && <DetailCard model={active} onClose={onClose} mobile />}
    </AdaptiveModal>
  )
}
