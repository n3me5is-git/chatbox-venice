import {useTemporaryMCPFilter} from '@/packages/local-mcp/useTemporaryFilter'
import {ImagePromptField} from '@/components/venice/ImagePromptField'
import { ProtectedPreviewGate } from '@/components/security/ProtectedPreviewGate'
import { chooseUploadSource } from '@/components/local-library/UploadSource'
import { AdaptiveModal } from '@/components/common/AdaptiveModal'
import { CreationUnlock } from '@/components/security/CreationUnlock'
import { forkT as ft } from '@/i18n/fork'
import { imageVariant } from '@shared/providers/definitions/models/venice/image-reference-model'
import { VeniceImageEditor } from '@/components/venice/VeniceImageEditor'
import { VeniceBalance } from '@/components/venice/VeniceBalance'
import { ChatGPTAllowance } from '@/components/settings/provider/ChatGPTAllowance'
import { ScopeUnlock,useScopeStatus } from '@/components/security/ScopeUnlock'
import { vaultRuntimeFor } from '@/packages/vault/runtime'
import platform from '@/platform'
import { lockedImageRecord } from '@/packages/vault/image-records'
import NiceModal from '@ebay/nice-modal-react'
import {
  ActionIcon,
  Box,
  Button,
  Flex,
  Loader,
  Menu,
  Group,
  NumberInput,
  Checkbox,
  ScrollArea,
  Stack,
  Text,
  UnstyledButton,
} from '@mantine/core'
import type { ImageGeneration, ImageGenerationModel } from '@shared/types'
import { ModelProviderEnum } from '@shared/types'
import { VeniceModelCost } from '@/components/venice/VeniceModelCost'
import {
  IconArrowUp,
  IconAspectRatio,
  IconChevronRight,
  IconHistory,
  IconPhoto,
  IconPlus,
} from '@tabler/icons-react'
import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { JK_PAGE_NAMES } from '@/analytics/jk-events'
import { ChatboxWelcomeCard } from '@/components/common/ChatboxWelcomeCard'
import errorNoticeClasses from '@/components/common/ErrorNotice.module.css'
import { VeniceModelInfo } from '@/components/venice/VeniceModelInfo'
import { VeniceModelBadges } from '@/components/venice/VeniceModelBadges'
import { VeniceImageSettings, VeniceNegativePrompt, VeniceTransparentBackground } from '@/components/settings/provider/VeniceSettings'
import { SEND_BUTTON_BLOCKED_CLASS } from '@/components/InputBox/inputSurface'
import Page from '@/components/layout/Page'
import { type ImageModelGroup, useImageModelGroups } from '@/hooks/useImageModelGroups'
import { useProviders } from '@/hooks/useProviders'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import useVersion from '@/hooks/useVersion'
import { getLogger } from '@/lib/utils'
import { resumeImageGenerationWithFollowUp } from '@/packages/chatbox-cli/image-task-follow-up'
import imageFailurePlaceholder from '@/static/images/errors/img-fail-placeholder.png'
import { useAuthInfoStore } from '@/stores/authInfoStore'
import { cancelGeneration, createAndGenerate, retryGeneration } from '@/stores/imageGenerationActions'
import {
  deleteRecord,
  IMAGE_GEN_LIST_QUERY_KEY,
  IMAGE_GEN_QUERY_KEY,
  imageGenerationStore,
  useCurrentGeneratingId,
  useCurrentRecordId,
  useImageGenerationHistory,
  useImageGenerationRecord,
} from '@/stores/imageGenerationStore'
import { lastUsedModelStore, useLastUsedModelStore } from '@/stores/lastUsedModelStore'
import { queryClient } from '@/stores/queryClient'
import { settingsStore, useSettingsStore } from '@/stores/settingsStore'
import * as toastActions from '@/stores/toastActions'
import { getHomeWelcomeCardMode } from '@/utils/homeWelcomeCard'
import { isImageToolRecord } from '@/packages/venice/image-tool-record'
import { EmptyState } from './-components/EmptyState'
import { GeneratedImagesGallery } from './-components/GeneratedImagesGallery'
import { HistoryPanel } from './-components/HistoryPanel'
import { ImageGenerationErrorTips } from './-components/ImageGenerationErrorTips'
import { MobileRatioDrawer } from './-components/MobileDrawers'
import {
  getHistoryImageModelDisplayName as resolveHistoryImageModelDisplayName,
  getImageModelDisplayName as resolveImageModelDisplayName,
} from './-components/model-display-name'
import {
  getImageModelRatioOptions,
  resolveImageModelSelection,
  resolveImageRatioSelection,
} from './-components/model-selection'
import { ImageComposerModelPicker } from './-components/ImageComposerModelPicker'
import { ImageReferenceNotice } from './-components/ImageReferenceNotice'
import { resolveReferenceSelection } from './-components/reference-selection'
import { PromptDisplay } from './-components/PromptDisplay'
import { ReferenceImagesPreview } from './-components/ReferenceImagesPreview'
import { LoadingShimmer } from './-components/Shimmer'
import { useReferenceImageDraft } from './-hooks/useReferenceImageDraft'

const log = getLogger('image-creator')

export const Route = createFileRoute('/image-creator/')({
  component: ImageCreatorPage,
})

/* ============================================
   Input Toolbar (Model/Ratio/Reference buttons)
   ============================================ */

interface InputToolbarProps {
  isSmallScreen: boolean
  modelGroups: ImageModelGroup[]
  selection: { provider: string; model: string } | null
  selectedRatio: string
  ratioOptions: string[]
  onRatioDrawerOpen: () => void
  onRatioSelect: (ratio: string) => void
  onModelSelect: (provider: string, model: string) => void
  onAddReference: () => void
  onNewCreation: () => void
}

function InputToolbar({
  isSmallScreen,
  modelGroups,
  selection,
  selectedRatio,
  ratioOptions,
  onRatioDrawerOpen,
  onRatioSelect,
  onModelSelect,
  onAddReference,
  onNewCreation,
}: InputToolbarProps) {
  const { t } = useTranslation()

  return (
    <Flex align="center" wrap="wrap" gap={4} w="100%" miw={0} justify="space-between" aria-label={ft('Image tools')}>
      <Flex align="center" wrap="wrap" gap={0} miw={0}>
        <ImageComposerModelPicker groups={modelGroups} selection={selection} onSelect={onModelSelect} />

        {/* Ratio Select */}
        {isSmallScreen ? (
          <UnstyledButton
            onClick={onRatioDrawerOpen}
            mih={44}
            className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--chatbox-background-tertiary)] transition-colors"
          >
            <IconAspectRatio size={16} className="text-[var(--chatbox-tint-secondary)]" />
            <Text size="sm" className="text-[var(--chatbox-tint-secondary)]">
              {selectedRatio}
            </Text>
            <IconChevronRight size={14} className="text-[var(--chatbox-tint-tertiary)] rotate-90" />
          </UnstyledButton>
        ) : (
          <Menu position="top" withinPortal shadow="md" radius="lg">
            <Menu.Target>
              <UnstyledButton className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--chatbox-background-tertiary)] transition-colors">
                <IconAspectRatio size={16} className="text-[var(--chatbox-tint-secondary)]" />
                <Text size="sm" className="text-[var(--chatbox-tint-secondary)]">
                  {selectedRatio}
                </Text>
                <IconChevronRight size={14} className="text-[var(--chatbox-tint-tertiary)] rotate-90" />
              </UnstyledButton>
            </Menu.Target>
            <Menu.Dropdown className="!rounded-lg" style={{ minWidth: 100 }}>
              {ratioOptions.map((ratio) => (
                <Menu.Item key={ratio} onClick={() => onRatioSelect(ratio)} className="!rounded-lg">
                  <Text size="sm" fw={500} ta="center">
                    {ratio}
                  </Text>
                </Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
        )}

        {/* Reference Image Button */}
        <UnstyledButton
          onClick={onAddReference}
          mih={44}
          className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--chatbox-background-tertiary)] transition-colors"
        >
          <IconPhoto size={16} className="text-[var(--chatbox-tint-secondary)]" />
          <Text size="sm" className="text-[var(--chatbox-tint-secondary)]">
            {t('Upload')}
          </Text>
        </UnstyledButton>
      </Flex>

      {/* Right Group: New Creation */}
      <Flex align="center" gap={4}>
        {/* New Creation Button */}
        {!isSmallScreen && (
          <Button
            variant="light"
            size="compact-md"
            radius="lg"
            fz="sm"
            leftSection={<IconPlus size={16} />}
            onClick={onNewCreation}
          >
            {t('New Creation')}
          </Button>
        )}
      </Flex>
    </Flex>
  )
}

/* ============================================
   Main Page Component
   ============================================ */

function ImageCreatorEmbeddedFrame({ children, right }: { children: React.ReactNode; title?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <Stack gap="sm" h="100%" mih={0}>
      <Group justify="end" style={{ flexShrink: 0 }}>{right}</Group>
      {children}
    </Stack>
  )
}
export function ImageCreatorPage({ onlyVenice = false, embedded = false }: { onlyVenice?: boolean; embedded?: boolean } = {}) {
  const { t } = useTranslation()
  const isSmallScreen = useIsSmallScreen()
  const { providers } = useProviders()
  const venicePrivacyFilter=useSettingsStore(state=>state.providers?.venice?.venice?.privacyFilter||'all')
  const allImageModelGroups = useImageModelGroups()
  const imageModelGroups = useMemo(() => onlyVenice ? allImageModelGroups.filter(group => group.providerId === 'venice') : allImageModelGroups, [allImageModelGroups, onlyVenice])
  const Frame = embedded ? ImageCreatorEmbeddedFrame : Page
  const [imageSettingsOpen,setImageSettingsOpen]=useState(false)
  const uploadSource=()=>chooseUploadSource({device:()=>fileInputRef.current?.click(),accept:'image/png,image/jpeg,image/webp',multiple:true,onLocal:files=>void handleImageUpload(files),onDeviceFiles:files=>void handleImageUpload(files)})
  const [batchCount, setBatchCount] = useState(1)
  const [saveProtected,setSaveProtected]=useState(false)
  const vault=vaultRuntimeFor(platform)
  const {revision:protectionRevision}=useScopeStatus(vault.keys)
  const hasLicense = useSettingsStore((s) => Boolean(s.licenseKey))
  const hasExpiredLicense = useSettingsStore((s) => s.hasExpiredLicense)
  const isLoggedIn = useAuthInfoStore((s) => Boolean(s.accessToken && s.refreshToken))
  const { isExceeded, isExceededResolved } = useVersion()
  const welcomeCardMode = useMemo(
    () =>
      getHomeWelcomeCardMode({
        providerCount: providers.length,
        isLoggedIn,
        hasLicense,
        hasExpiredLicense,
        hideForStoreReview: isExceeded || !isExceededResolved,
      }),
    [providers.length, isLoggedIn, hasLicense, hasExpiredLicense, isExceeded, isExceededResolved]
  )

  const [prompt, setPrompt] = useState('')
  const {
    images: referenceImages,
    upload: handleImageUpload,
    addReference: handleUseAsReference,
    removeReference: handleRemoveReferenceImage,
    replace: replaceReferenceImages,
    clear: clearReferenceImages,
    beginSubmission,
    cropReference,
    isImporting: isImportingReferences,
    importError: referenceImportError,
  } = useReferenceImageDraft()
  const picture = useLastUsedModelStore((state) => state.picture)
  const [showHistory, setShowHistory] = useState(true)
  const [showMobileHistory, setShowMobileHistory] = useState(false)
  const referenceSelection = useMemo(() => {
    const preferredModel = referenceImages.length && picture && (!onlyVenice || picture.provider === ModelProviderEnum.Venice)
      ? { provider: picture.provider, model: picture.modelId }
      : resolveImageModelSelection(imageModelGroups, picture?.provider ?? ModelProviderEnum.ChatboxAI, picture?.modelId ?? '')
    return resolveReferenceSelection(imageModelGroups, preferredModel, referenceImages.length)
  }, [imageModelGroups, onlyVenice, picture, referenceImages.length])
  const { selection, groups: selectableGroups, review } = referenceSelection
  const [confirmedReview, setConfirmedReview] = useState<string>()
  useEffect(() => { if (!review) setConfirmedReview(undefined) }, [review?.key])
  const pendingReview = review?.key !== confirmedReview ? review : undefined
  const canSubmitWithModel = !!selection && !referenceSelection.requiresReference && !pendingReview
  const selectedProvider = selection?.provider ?? ''
  const selectedModel = selection?.model ?? ''
  const [selectedRatio, setSelectedRatio] = useState<string>('auto')
  const [showRatioDrawer, setShowRatioDrawer] = useState(false)

  const selectedModelCapabilities = useMemo(
    () =>
      imageModelGroups
        .find((group) => group.providerId === selectedProvider)
        ?.models.find((model) => model.modelId === selectedModel)?.capabilities,
    [imageModelGroups, selectedProvider, selectedModel]
  )
  const ratioOptions = useMemo(
    () => getImageModelRatioOptions(selectedModel, selectedModelCapabilities),
    [selectedModel, selectedModelCapabilities]
  )

  const selectedOption = imageModelGroups.find(group => group.providerId === selectedProvider)?.models.find(model => model.modelId === selectedModel)
  const currentGeneratingId = useCurrentGeneratingId()
  const currentRecordId = useCurrentRecordId()
  const { data: currentRecordRaw } = useImageGenerationRecord(currentRecordId)
  const visibleMCP=useTemporaryMCPFilter()
  const visibleRecord=currentRecordRaw?.protection&&!vault.keys.isUnlocked(currentRecordRaw.protection)?lockedImageRecord(currentRecordRaw):currentRecordRaw
  const currentRecord = !currentRecordRaw || isImageToolRecord(currentRecordRaw) ||
    !visibleMCP(visibleRecord?.source?.sessionId) || onlyVenice && visibleRecord?.model.provider !== 'venice'
    ? undefined : visibleRecord

  const {
    data: historyData,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading: historyLoading,
  } = useImageGenerationHistory()

  const historyCache = useMemo(() => {
    return (historyData?.pages.flatMap((page) => page.items) ?? []).filter(record => visibleMCP(record.source?.sessionId) && !isImageToolRecord(record) && (!onlyVenice || record.model.provider === 'venice')).map(record=>record.protection&&!vault.keys.isUnlocked(record.protection)?lockedImageRecord(record):record)
  }, [historyData, onlyVenice, protectionRevision,visibleMCP])
  useEffect(()=>{void queryClient.invalidateQueries({queryKey:[IMAGE_GEN_LIST_QUERY_KEY]});void queryClient.invalidateQueries({queryKey:[IMAGE_GEN_QUERY_KEY]});if(!vault.keys.isUnlocked('app')&&(saveProtected||currentRecordRaw?.protection))setPrompt('')},[protectionRevision])

  const isCurrentlyGenerating = currentGeneratingId !== null

  const fileInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    setSelectedRatio((prev) => resolveImageRatioSelection(prev, ratioOptions))
  }, [ratioOptions])

  const handleModelSelect = useCallback(
    (provider: string, model: string) => {
      lastUsedModelStore.getState().setPictureModel(provider, model)

      const capabilities = imageModelGroups
        .find((group) => group.providerId === provider)
        ?.models.find((option) => option.modelId === model)?.capabilities
      const newRatioOptions = getImageModelRatioOptions(model, capabilities)
      setSelectedRatio((prev) => resolveImageRatioSelection(prev, newRatioOptions))
    },
    [imageModelGroups]
  )

  const handleSubmit = useCallback(async () => {
    if (!prompt.trim() || isCurrentlyGenerating || isImportingReferences || referenceImportError || !canSubmitWithModel) return
    if (!selectedModel) {
      toastActions.add(t('Please select a model'))
      return
    }

    if (selectedProvider === ModelProviderEnum.ChatboxAI && !settingsStore.getState().licenseKey) {
      toastActions.add(t('Please log in to Chatbox AI first'))
      return
    }

    try {
      if(saveProtected)await vault.keys.key('app')
      const submission = beginSubmission()
      try {
        await createAndGenerate(
          {
            prompt: prompt.trim(),
            protection: saveProtected?'app':undefined,
            referenceImages: submission.referenceImages,
            model: { provider: selectedProvider, modelId: selectedModel },
            imageGenerateNum: batchCount,
            aspectRatio: selectedRatio,
            parentIds: submission.parentIds.length > 0 ? submission.parentIds : undefined,
          },
          { onRecordCreated: submission.commit }
        )
      } catch (error) {
        await submission.rollback()
        throw error
      }
      if (submission.complete()) setPrompt('')
    } catch (error) {
      log.error('Failed to generate image:', error)
      toastActions.add(error instanceof Error?error.message:ft('Unable to generate image'))
    }
  }, [prompt, beginSubmission, selectedProvider, selectedModel, selectedRatio, isCurrentlyGenerating, isImportingReferences, referenceImportError, canSubmitWithModel, batchCount, t,saveProtected,vault])

  const handleQuickPromptSubmit = useCallback((quickPrompt:string)=>{if(isCurrentlyGenerating)return;setPrompt(quickPrompt);textareaRef.current?.focus()},[isCurrentlyGenerating])

  const handleReportGeneratedImage = useCallback(async (record: ImageGeneration) => {
    const contentId = [
      `Image generation prompt: ${record.prompt}`,
      `Record ID: ${record.id}`,
      record.taskId ? `Task ID: ${record.taskId}` : undefined,
      record.generatedImages.length > 0 ? `Images: ${record.generatedImages.join(', ')}` : undefined,
      `Model: ${record.model.provider}/${record.model.modelId}`,
    ]
      .filter((item): item is string => Boolean(item))
      .join('\n')

    await NiceModal.show('report-content', { contentId })
  }, [])

  const handleHistoryClick = useCallback(
    async (record: ImageGeneration) => {
      imageGenerationStore.getState().setCurrentRecordId(record.id)
      if(record.protectedRecord)return
      setPrompt(record.prompt)

      await replaceReferenceImages(record.referenceImages.map((key) => ({ storageKey: key })))
    },
    [replaceReferenceImages]
  )

  const handleNewCreation = useCallback(() => {
    void clearReferenceImages()
    imageGenerationStore.getState().setCurrentRecordId(null)
    setPrompt('')
    setConfirmedReview(undefined)
    textareaRef.current?.focus()
  }, [clearReferenceImages])

  const handleLoadMoreHistory = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      void fetchNextPage()
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])

  const handleDelete = useCallback(async (id: string) => {
    try {
      await deleteRecord(id)
      queryClient.invalidateQueries({ queryKey: [IMAGE_GEN_LIST_QUERY_KEY] })
    } catch (error) {
      log.error('Failed to delete record:', error)
    }
  }, [])

  const getImageModelDisplayName = useCallback(
    (model: ImageGenerationModel) => resolveImageModelDisplayName(model, { imageModelGroups, providers }),
    [imageModelGroups, providers]
  )

  const getHistoryImageModelDisplayName = useCallback(
    (model: ImageGenerationModel) => resolveHistoryImageModelDisplayName(model, { imageModelGroups, providers }),
    [imageModelGroups, providers]
  )

  const headerRight = isSmallScreen ? (
    <Group gap={0} wrap="nowrap" className="controls">
      <ActionIcon variant="subtle" color="gray" size={44} aria-label={t('New Creation')} onClick={handleNewCreation}><IconPlus size={20} /></ActionIcon>
      <ActionIcon variant="subtle" color="gray" size={44} aria-label={t('History')} onClick={() => setShowMobileHistory(true)}><IconHistory size={20} /></ActionIcon>
    </Group>
  ) : (
    <UnstyledButton
      onClick={() => setShowHistory(!showHistory)}
      className={`controls flex items-center gap-1.5 px-3 py-1.5 rounded-lg ${showHistory ? 'bg-[var(--chatbox-background-tertiary)]' : 'bg-[var(--chatbox-background-secondary)]'}`}
    >
      <IconHistory size={18} className="text-[var(--chatbox-tint-secondary)]" />
      <Text size="sm" className="text-[var(--chatbox-tint-secondary)]">
        {t('History')}
      </Text>
    </UnstyledButton>
  )

  const results = (
            <Box maw={900} mx="auto" py="xl" px="md">
              {!currentRecord && <EmptyState onPromptSelect={handleQuickPromptSubmit} />}

              {currentRecord && (
                <ProtectedPreviewGate key={currentRecord.id} scope={currentRecord.protection}><Stack gap="lg" className="animate-in fade-in duration-300">
                  {currentRecord.status === 'generating' && currentRecord.generatedImages.length === 0 && (
                    <LoadingShimmer />
                  )}

                  {currentRecord.status === 'error' && currentRecord.generatedImages.length === 0 && (
                    <div className={errorNoticeClasses.placeholder}>
                      <img src={imageFailurePlaceholder} alt="" />
                    </div>
                  )}

                  {currentRecord.generatedImages.length > 0 && (
                    <Flex justify="center" w="100%">
                      <GeneratedImagesGallery
                        images={currentRecord.generatedImages}
                        thumbnails={currentRecord.generatedImageThumbnails}
                        onUseAsReference={(urlOrKey) => handleUseAsReference(urlOrKey, currentRecord.id)}
                        onReport={() => void handleReportGeneratedImage(currentRecord)}
                      />
                    </Flex>
                  )}

                  <Group justify="center" wrap="wrap">
                    {currentRecord.protectedRecord?<CreationUnlock keys={vault.keys} protection={currentRecord.protection}/>:<Button size="xs" variant="default" disabled={isCurrentlyGenerating} onClick={()=>void(async()=>{try{if(!currentRecord.protection)await vault.keys.key('app');await platform.getImageGenerationStorage().update(currentRecord.id,{protection:currentRecord.protection?undefined:'app'});await queryClient.invalidateQueries({queryKey:[IMAGE_GEN_QUERY_KEY]});await queryClient.invalidateQueries({queryKey:[IMAGE_GEN_LIST_QUERY_KEY]})}catch(error){toastActions.add(error instanceof Error?error.message:String(error))}})()}>{currentRecord.protection?ft('Make this creation public'):ft('Protect this creation')}</Button>}
                    <Button size="xs" variant="default" onClick={() => { setPrompt(currentRecord.prompt); textareaRef.current?.focus() }}>{ft("Reuse prompt")}</Button>
                    {!!currentRecord.generatedImages.length && <Button size="xs" variant="light" onClick={() => {
                      if(currentRecord.model.provider==='venice'){void NiceModal.show(VeniceImageEditor,{record:currentRecord,models:imageModelGroups.filter(group=>group.providerId==='venice').flatMap(group=>group.models),onCreated:(id:string)=>imageGenerationStore.getState().setCurrentRecordId(id)});return}
                      const edit = imageModelGroups.filter(group => group.providerId === currentRecord.model.provider).flatMap(group => group.models.map(model => ({ group, model }))).find(({ model }) => !!model.capabilities?.inputReferences && (model.capabilities.inputReferences.max || 1) > 0)
                      if (!edit) { toastActions.add(ft("Select or configure a model that supports image editing")); return }
                      handleModelSelect(edit.group.providerId, edit.model.modelId); setPrompt(currentRecord.prompt); void handleUseAsReference(currentRecord.generatedImages[0], currentRecord.id); textareaRef.current?.focus()
                    }}>{ft("Remix / edit image")}</Button>}
                  </Group>
                  <PromptDisplay
                    prompt={currentRecord.prompt}
                    modelDisplayName={getImageModelDisplayName(currentRecord.model)}
                    referenceImageCount={currentRecord.referenceImages.length}
                  />

                  {currentRecord.status !== 'done' && currentRecord.taskId && !isCurrentlyGenerating && (
                    <Flex justify="center" w="100%">
                      <Button variant="light" onClick={() => void resumeImageGenerationWithFollowUp(currentRecord.id)}>
                        {t('Resume Generation')}
                      </Button>
                    </Flex>
                  )}

                  {currentRecord.status === 'error' && (
                    <ImageGenerationErrorTips
                      record={currentRecord}
                      onRetry={() => void retryGeneration(currentRecord.id)}
                      isRetrying={isCurrentlyGenerating}
                    />
                  )}
                </Stack></ProtectedPreviewGate>
              )}
            </Box>
  )

  const composer = (
            <Box px="sm" py="xs" style={isSmallScreen ? undefined : {
              maxHeight: '48dvh', overflowY: 'auto', overscrollBehavior: 'contain',
            }}>
              <Stack gap="sm" maw={800} mx="auto">
                {!currentRecord && welcomeCardMode !== 'none' && (
                  <ChatboxWelcomeCard mode={welcomeCardMode} pageName={JK_PAGE_NAMES.IMAGE_PAGE} />
                )}

                <ReferenceImagesPreview
                  images={referenceImages}
                  onCrop={key=>void cropReference(key).catch(error=>toastActions.add(String(error instanceof Error?error.message:error)))}
                  onRemove={handleRemoveReferenceImage}
                  onAddClick={uploadSource}
                />
                {isImportingReferences&&<Text size="xs" c="dimmed">{ft('Wait until the reference images have finished loading')}</Text>}
                {referenceImportError&&<Group><Text size="xs" c="red">{ft(referenceImportError)}</Text><Button size="compact-xs" variant="subtle" onClick={()=>void clearReferenceImages()}>{ft('Clear selection')}</Button></Group>}
                {pendingReview && <ImageReferenceNotice key={pendingReview.key} review={pendingReview} onConfirm={() => setConfirmedReview(pendingReview.key)} />}
                {referenceImages.length > 0 && !selection && <Text size="sm" c="orange.8">{ft(selectableGroups.length ? 'Choose a model that accepts all attached images before generating.' : 'No available model can use all attached images. Remove an image or enable a compatible model.')}</Text>}
                {referenceSelection.requiresReference && <Text size="sm" c="dimmed">{ft('Add a reference image to use this model.')}</Text>}
                {selectedProvider==='venice'&&selectedOption&&referenceImages.length===0&&<Text size="xs" c="dimmed">{ft(imageVariant(selectedOption.vendorMetadata)||'Images')}{selectedOption.capabilities?.inputReferences?' · '+ft('Up to {{count}} reference images',{count:selectedOption.capabilities.inputReferences.max??1}):''}</Text>}
                {selectedProvider===ModelProviderEnum.OpenAISubscription&&selectedOption?.capabilities?.inputReferences&&<Text size="xs" c="dimmed">{ft('Up to {{count}} local references; your account may apply additional limits.',{count:selectedOption.capabilities.inputReferences.max??1})}</Text>}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  style={{ display: 'none' }}
                  onChange={event => {
                    const files = Array.from(event.currentTarget.files ?? [])
                    event.currentTarget.value = ''
                    void handleImageUpload(files)
                  }}
                />

                <Box
                  className="rounded-lg bg-[var(--chatbox-background-secondary)] px-3 py-2"
                  style={{ border: '1px solid var(--chatbox-border-primary)' }}
                >
                  <Stack gap="xs">
                    {/* Input Row */}
                    <Flex align="flex-end" gap={4}>
                      <ImagePromptField
                        ref={textareaRef}
                        placeholder={t('Describe the image you want to create...') || ''}
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        onPaste={(e) => {
                          const items = Array.from(e.clipboardData.items)
                          const images = items
                            .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
                            .map((item) => item.getAsFile())
                            .filter((file): file is File => file !== null)
                          if (images.length === 0) return

                          if (!items.some((item) => item.kind === 'string' && item.type === 'text/plain')) {
                            e.preventDefault()
                          }
                          handleImageUpload(images)
                        }}
                        minRows={2}
                        maxRows={6}
                        autosize
                        size="sm"
                        className="flex-1"
                        styles={{
                          root: { flex: 1 },
                          wrapper: { flex: 1 },
                          input: {
                            border: 'none',
                            backgroundColor: 'transparent',
                            paddingLeft: 8,
                            paddingRight: 8,
                            '&:focus': { border: 'none', boxShadow: 'none' },
                          },
                        }}
                      />

                      {/* Send / Stop Button */}
                      <ActionIcon
                        size={36}
                        aria-label={isCurrentlyGenerating ? t('Cancel') : ft('Generate image')}
                        variant="filled"
                        color={isCurrentlyGenerating ? 'dark' : 'chatbox-brand'}
                        radius="xl"
                        onClick={isCurrentlyGenerating ? cancelGeneration : handleSubmit}
                        disabled={(!prompt.trim() || !selectedModel || isImportingReferences || !!referenceImportError || !canSubmitWithModel) && !isCurrentlyGenerating}
                        className={`shrink-0 mb-1 ${(!prompt.trim() || !selectedModel) && !isCurrentlyGenerating ? SEND_BUTTON_BLOCKED_CLASS : ''}`}
                        style={{ cursor: isCurrentlyGenerating ? 'pointer' : undefined }}
                      >
                        {isCurrentlyGenerating ? <Loader size={16} color="white" /> : <IconArrowUp size={16} />}
                      </ActionIcon>
                    </Flex>

                    {selectedProvider === ModelProviderEnum.Venice && !embedded && <VeniceBalance />}
                    {selectedProvider === ModelProviderEnum.OpenAISubscription && <><ChatGPTAllowance compact /><Text size="xs" c="dimmed">{ft('ChatGPT Images lets the subscription backend choose the image model. Add a custom image model and select its endpoint to request a specific model ID.')}</Text></>}
                    <Button size="xs" variant="subtle" onClick={()=>setImageSettingsOpen(true)}>{ft('Image settings')}</Button>
                    {selectedProvider===ModelProviderEnum.Venice&&<><VeniceNegativePrompt model={selectedOption}/><VeniceTransparentBackground model={selectedOption} /></>}
                    <AdaptiveModal opened={imageSettingsOpen} onClose={()=>setImageSettingsOpen(false)} title={ft('Image settings')} size="lg"><Stack>{selectedProvider===ModelProviderEnum.Venice&&<VeniceImageSettings model={selectedOption} showNegativePrompt={false} showTransparentBackground={false}/>}

                    {/* Toolbar Row */}
                    <Checkbox label={ft('Save new creations as protected')} checked={saveProtected} onChange={event=>setSaveProtected(event.currentTarget.checked)}/>
                    {saveProtected&&!vault.keys.isUnlocked('app')&&<ScopeUnlock keys={vault.keys}/>}
                    <Group justify="space-between" align="end" wrap="wrap"><NumberInput label={ft('Images per request')} description={ft("Each image may incur a cost")} min={1} max={4} value={batchCount} onChange={value => setBatchCount(Math.min(4, Math.max(1, Number(value) || 1)))} w={170} />
                    {selectedProvider === 'venice' && <><VeniceModelBadges metadata={selectedOption?.vendorMetadata} /><VeniceModelInfo model={selectedOption ? { id: selectedModel, type: String(selectedOption.vendorMetadata?.veniceType || 'image'), model_spec: selectedOption.vendorMetadata } : undefined} /></>}</Group>
                    </Stack></AdaptiveModal>
                    {selectedProvider==='venice'&&selectedOption&&<VeniceModelCost metadata={selectedOption.vendorMetadata} showLabel/>}
                    {(onlyVenice||selectedProvider==='venice')&&venicePrivacyFilter!=='all'&&<Text size="xs" c="dimmed">{ft('Some models are hidden by your Venice Privacy Only filter.')}</Text>}
                  </Stack>
                </Box>

                <Text className="disclaimer-safe-area" size="xs" c="dimmed" ta="center">
                  {t('AI-generated images may not be accurate. Review output carefully.')}
                </Text>
              </Stack>
            </Box>
  )

  const toolbar = (
            <Box maw={800} w="100%" mx="auto" px="sm" pt={4} style={{ flexShrink: 0 }}>
              <InputToolbar
                isSmallScreen={isSmallScreen}
                modelGroups={selectableGroups}
                selection={selection}
                selectedRatio={selectedRatio}
                ratioOptions={ratioOptions}
                onRatioDrawerOpen={() => setShowRatioDrawer(true)}
                onRatioSelect={setSelectedRatio}
                onModelSelect={handleModelSelect}
                onAddReference={uploadSource}
                onNewCreation={handleNewCreation}
              />
            </Box>
  )

  return (
    <Frame title={t('Image Creator')} right={headerRight}>
      <Flex flex={1} mih={0} h={embedded ? undefined : '100%'} className="overflow-hidden relative">
        <Flex direction="column" flex={1} mih={0} miw={0}>
          {isSmallScreen ? (
            <>
              {toolbar}
              <Box flex={1} mih={0} data-image-creator-scroll
                style={{ overflowY: 'auto', overscrollBehaviorY: 'contain', touchAction: 'pan-y' }}>
                {currentRecord && results}
                {composer}
                {!currentRecord && results}
              </Box>
            </>
          ) : (
            <>
              <ScrollArea flex={1} mih={0} type="auto" offsetScrollbars scrollbars="y">{results}</ScrollArea>
              <Box style={{ flexShrink: 0 }}>{composer}</Box>
              {toolbar}
            </>
          )}
        </Flex>

        <HistoryPanel
          show={isSmallScreen ? showMobileHistory : showHistory}
          isMobile={isSmallScreen}
          historyCache={historyCache}
          historyLoading={historyLoading}
          currentRecordId={currentRecord?.id ?? null}
          getModelDisplayName={(record) => getHistoryImageModelDisplayName(record.model)}
          hasNextPage={hasNextPage}
          isFetchingNextPage={isFetchingNextPage}
          onItemClick={(record) => {
            handleHistoryClick(record)
            if (isSmallScreen) setShowMobileHistory(false)
          }}
          onLoadMore={handleLoadMoreHistory}
          onNewCreation={() => {
            handleNewCreation()
            if (isSmallScreen) setShowMobileHistory(false)
          }}
          onClose={() => isSmallScreen ? setShowMobileHistory(false) : setShowHistory(false)}
          onDelete={handleDelete}
        />

        {isSmallScreen && (
          <>
            <MobileRatioDrawer
              open={showRatioDrawer}
              onOpenChange={setShowRatioDrawer}
              options={ratioOptions}
              selectedRatio={selectedRatio}
              onSelect={setSelectedRatio}
            />
          </>
        )}
      </Flex>
    </Frame>
  )
}
