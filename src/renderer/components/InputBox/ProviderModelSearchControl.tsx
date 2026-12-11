import { ActionIcon, Group, Stack, Switch, Text } from '@mantine/core'
import { canToggleCustomWebSearch } from '@shared/models/utils/extra-body'
import { CHATGPT_SUB_PROVIDER } from '@shared/oauth/chatgpt-subscription'
import type { ProviderSettings, SessionSettings } from '@shared/types'
import { IconSettings, IconWorldSearch } from '@tabler/icons-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { rendererApplication } from '@/app/renderer-application'
import { forkT as ft } from '@/i18n/fork'
import { navigateToSettings } from '@/modals/settings-navigation'
import * as toastActions from '@/stores/toastActions'
import { useUIStore } from '@/stores/uiStore'

interface ProviderModelSearchControlProps {
  sessionId: string
  providerId?: string
  modelId?: string
  sessionSettings?: SessionSettings
  providerSettings?: ProviderSettings
  onOpenSettings: () => void
}

export function ProviderModelSearchControl({
  sessionId,
  providerId,
  modelId,
  sessionSettings,
  providerSettings,
  onOpenSettings,
}: ProviderModelSearchControlProps) {
  const { t } = useTranslation()
  const draft = useUIStore(state => state.newSessionState)
  const setDraft = useUIStore(state => state.setNewSessionState)
  const [saving, setSaving] = useState(false)
  const subscription = providerId === CHATGPT_SUB_PROVIDER
  const model = providerSettings?.models?.find(row => row.modelId === modelId)
    ?? providerSettings?.catalogModels?.find(row => row.modelId === modelId)
  if (!providerId || providerId === 'venice' || (!subscription && !model?.nativeWebSearch)) return null

  const field = subscription ? 'subscriptionWebSearch' : 'customWebSearch'
  const defaultEnabled = subscription ? providerSettings?.subscriptionWebSearch === true : true
  const checked = (sessionId === 'new' ? draft?.[field] : sessionSettings?.[field]) ?? defaultEnabled
  const configurable = subscription || canToggleCustomWebSearch(model)
  const label = ft(subscription ? 'ChatGPT native web search' : 'Provider native search')
  const description = !configurable ? ft('Configure native search in the model settings')
    : checked ? ft('Searches through the model provider') : ft('Paused for this chat')

  async function setEnabled(enabled: boolean) {
    if (sessionId === 'new') {
      setDraft(current => ({ ...current, [field]: enabled }))
      return
    }
    setSaving(true)
    try {
      await rendererApplication.sessions.updateSessionHeader(sessionId, current => {
        if (!current) throw new Error('Session not found')
        return { ...current, settings: { ...current.settings, [field]: enabled } }
      })
    } catch {
      toastActions.add(t('Failed to save settings'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Group gap="xs" wrap="nowrap" p="sm" pl="xs">
      <IconWorldSearch size={17} opacity={checked && configurable ? 1 : 0.5} />
      <Stack gap={1} flex={1} miw={0}>
        <Text size="sm">{label}</Text>
        <Text size="xs" c="dimmed">{description}</Text>
      </Stack>
      <Switch size="xs" aria-label={label} checked={checked && configurable} disabled={saving || !configurable}
        onChange={event => void setEnabled(event.currentTarget.checked)} />
      <ActionIcon size="sm" variant="subtle" aria-label={ft('Native search settings')} onClick={() => {
        onOpenSettings()
        navigateToSettings('/provider/' + providerId)
      }}>
        <IconSettings size={16} />
      </ActionIcon>
    </Group>
  )
}
