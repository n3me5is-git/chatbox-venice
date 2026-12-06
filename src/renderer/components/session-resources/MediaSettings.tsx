import { Alert, Button, Checkbox, Group, Progress, Stack, Text } from '@mantine/core'
import { useEffect, useRef, useState } from 'react'
import { forkT as ft } from '@/i18n/fork'
import {
  clearMediaRuntime,
  installMediaRuntime,
  MEDIA_CACHE_CHANGED,
  mediaRuntimeStatus,
} from '@/packages/session-resources/media-cache'
import { sessionMediaExecution } from '@/packages/session-resources/media-execution'
import type { MediaEngine } from '@shared/session-media'

export function MediaSettings({
  sessionId,
  enabled,
  toolsEnabled,
  onChanged,
}: {
  sessionId: string
  enabled: boolean
  toolsEnabled: boolean
  onChanged: () => void
}) {
  const [engines, setEngines] = useState<Awaited<ReturnType<typeof mediaRuntimeStatus>>>([])
  const [busy, setBusy] = useState<MediaEngine | 'toggle'>()
  const [progress, setProgress] = useState<number>()
  const [error, setError] = useState('')
  const abort = useRef<AbortController>()
  useEffect(() => {
    let active = true
    const refresh = () =>
      void mediaRuntimeStatus()
        .then((rows) => {
          if (active) setEngines(rows)
        })
        .catch(() => {
          if (active) setError('Could not read local media downloads')
        })
    refresh()
    window.addEventListener(MEDIA_CACHE_CHANGED, refresh)
    return () => {
      active = false
      abort.current?.abort()
      window.removeEventListener(MEDIA_CACHE_CHANGED, refresh)
    }
  }, [])
  const run = async (target: MediaEngine | 'toggle', action: () => Promise<unknown>) => {
    setBusy(target)
    setError('')
    try {
      await action()
      if (target === 'toggle') onChanged()
    } catch (reason) {
      if (!abort.current?.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(undefined)
      setProgress(undefined)
      abort.current = undefined
    }
  }
  return (
    <Stack gap="xs">
      <Text fw={500}>{ft('Local media tools')}</Text>
      <Text size="xs" c="dimmed">
        {ft('Download an engine on this device to process session audio and video offline.')}
      </Text>
      {error && (
        <Alert color="red" role="alert">
          {ft(error)}
        </Alert>
      )}
      {engines.map((row) => (
        <Stack key={row.engine} gap={4}>
          <Group justify="space-between" gap="xs" wrap="wrap">
            <Stack gap={0}>
              <Text size="sm">
                {row.engine === 'ffmpeg' ? 'FFmpeg.wasm' : 'Mediabunny'} · {(row.bytes / 1048576).toFixed(1)} MiB
              </Text>
              <Text size="xs" c="dimmed">
                {ft(
                  row.engine === 'ffmpeg'
                    ? 'Join clips, add a soundtrack, convert and trim.'
                    : 'Convert and trim using compatible device codecs.'
                )}
              </Text>
            </Stack>
            {row.installed ? (
              <Button
                size="xs"
                variant="subtle"
                disabled={!!busy}
                onClick={() =>
                  void run(row.engine, async () => {
                    sessionMediaExecution.cancel(undefined, row.engine)
                    await clearMediaRuntime(row.engine)
                  })
                }
              >
                {ft('Remove download')}
              </Button>
            ) : (
              <Button
                size="xs"
                variant="default"
                disabled={!!busy}
                onClick={() =>
                  void run(row.engine, () => {
                    const controller = new AbortController()
                    abort.current = controller
                    setProgress(0)
                    return installMediaRuntime(row.engine, controller.signal, (ratio) =>
                      setProgress(Math.floor(ratio * 100))
                    )
                  })
                }
              >
                {ft('Download')}
              </Button>
            )}
          </Group>
          {busy === row.engine && progress !== undefined && (
            <Group gap="xs" wrap="nowrap">
              <Progress value={progress} style={{ flex: 1 }} aria-label={ft('Download progress')} />
              <Button size="xs" variant="subtle" onClick={() => abort.current?.abort()}>
                {ft('Stop')}
              </Button>
            </Group>
          )}
        </Stack>
      ))}
      <Checkbox
        label={ft('Allow local media tools in this chat')}
        checked={enabled}
        disabled={!!busy || (!enabled && (!toolsEnabled || !engines.some((row) => row.installed)))}
        onChange={(event) => {
          const next = event.currentTarget.checked
          void run('toggle', async () => {
            if (!next) sessionMediaExecution.cancel(sessionId)
            const { sessionFiles } = await import('@/packages/session-resources/files')
            await sessionFiles.media(sessionId, next)
          })
        }}
      />
    </Stack>
  )
}
