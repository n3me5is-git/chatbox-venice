import { Checkbox, NumberInput, Select, SimpleGrid, Stack, Text } from '@mantine/core'
import { forkT as ft } from '@/i18n/fork'
import type { topazVideoControls } from '@shared/providers/definitions/models/venice/topaz-video'

const labels = {
  creativity: 'Creativity', realism: 'Realism', sharp: 'Sharpness', softness: 'Softness',
  compression: 'Compression artifact removal', noise: 'Noise reduction', halo: 'Halo reduction',
  grain: 'Film grain', recover_detail: 'Recover detail', target_fps: 'Frame rate',
  slowdown_factor: 'Slow-motion factor', output_format: 'Output format',
}

export function TopazVideoFields({ controls, values, onChange }: {
  controls: NonNullable<ReturnType<typeof topazVideoControls>>
  values: Record<string, unknown>
  onChange: (values: Record<string, unknown>) => void
}) {
  const engine = String(values.enhancement_model ?? '')
  const set = (key: string, value: unknown) => onChange({ ...values, [key]: value })
  const scales = engine && controls.no_upscale_models.includes(engine) ? [1] : controls.scales
  return <Stack gap="xs">
    <Text size="sm" c="dimmed">{ft('The source video determines the duration. Use Show cost to request a quote.')}</Text>
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      {!!controls.models.length && <Select label={ft('Enhancement engine')} data={controls.models.map(row => ({ value: row.value, label: row.display }))}
        comboboxProps={{ withinPortal: false }} clearable value={engine || null} placeholder={ft('Recommended by the model')}
        onChange={value => set('enhancement_model', value ?? undefined)} />}
      {!!scales.length && <Select label={ft('Upscale factor')} data={scales.map(value => ({ value: String(value), label: value === 1 ? ft('Keep source resolution') : value + '×' }))}
        comboboxProps={{ withinPortal: false }} clearable disabled={scales.length === 1} value={scales.length === 1 ? String(scales[0]) : String(values.upscale_factor ?? '') || null}
        placeholder={ft('Recommended by the model')} onChange={value => set('upscale_factor', value ? Number(value) : undefined)} />}
      {controls.selects.map(row => <Select key={row.param} label={ft(labels[row.param])}
        data={row.options.filter(Boolean).map(value => ({ value, label: row.param === 'target_fps' ? value + ' fps' : row.param === 'slowdown_factor' ? value + '×' : value }))}
        placeholder={ft('Recommended by the model')} comboboxProps={{ withinPortal: false }} clearable
        value={String(values[row.param] ?? row.default) || null} onChange={value => set(row.param, value ?? '')} />)}
      {controls.sliders.filter(row => !row.only_for_models || row.only_for_models.includes(engine)).map(row =>
        <NumberInput key={row.param} label={ft(labels[row.param])} min={row.min} max={row.max} step={row.param === 'softness' ? 1 : 0.05}
          placeholder={String(row.default)} value={typeof values[row.param] === 'number' ? values[row.param] as number : ''}
          onChange={value => set(row.param, typeof value === 'number' ? value : undefined)} />)}
    </SimpleGrid>
    {controls.h264_output && <Checkbox label={ft('Use H.264 output')} checked={values.h264_output === true}
      onChange={event => set('h264_output', event.currentTarget.checked)} />}
  </Stack>
}
