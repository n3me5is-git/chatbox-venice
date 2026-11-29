import { z } from 'zod'
import type { MediaCatalogItem } from './media'

const schema = z.object({
  models: z.array(z.object({ display: z.string(), value: z.string() })).max(50).default([]),
  sliders: z.array(z.object({ param: z.enum(['creativity', 'realism', 'sharp', 'softness', 'compression', 'noise', 'halo', 'grain', 'recover_detail']),
    min: z.number(), max: z.number(), default: z.number(), only_for_models: z.array(z.string()).optional() })).max(12).default([]),
  selects: z.array(z.object({ param: z.enum(['target_fps', 'slowdown_factor', 'output_format']), options: z.array(z.string()).max(12), default: z.string() })).max(6).default([]),
  prompt: z.boolean().default(false), h264_output: z.boolean().default(false),
  no_upscale_models: z.array(z.string()).default([]),
})

export function topazVideoControls(model?: MediaCatalogItem) {
  if (model?.type !== 'video' || !model.id.startsWith('topaz-video-')) return undefined
  const constraints = model.model_spec?.constraints
  const parsed = schema.safeParse(constraints?.topaz ?? {})
  if (!parsed.success) return undefined
  const scales = Array.isArray(constraints?.resolutions)
    ? constraints.resolutions.flatMap(value => typeof value === 'string' && /^[124]x$/.test(value) ? [Number(value[0])] : [])
    : []
  return { ...parsed.data, scales }
}

export function topazVideoOptions(model: MediaCatalogItem | undefined, values: Record<string, unknown>) {
  const controls = topazVideoControls(model)
  if (!controls) return {}
  const options: Record<string, unknown> = {}
  const engine = controls.models.find(row => row.value === values.enhancement_model)?.value
  if (engine) options.enhancement_model = engine
  if (engine && controls.no_upscale_models.includes(engine)) options.upscale_factor = 1
  else if (typeof values.upscale_factor === 'number' && controls.scales.includes(values.upscale_factor)) options.upscale_factor = values.upscale_factor
  for (const slider of controls.sliders) {
    const value = values[slider.param]
    if ((!slider.only_for_models || engine && slider.only_for_models.includes(engine)) &&
      typeof value === 'number' && value >= slider.min && value <= slider.max) options[slider.param] = value
  }
  for (const select of controls.selects) {
    const value = values[select.param]
    const option = String(value ?? '')
    if (option && select.options.includes(option)) options[select.param] = select.param === 'output_format' ? option : Number(option)
  }
  if (controls.h264_output && typeof values.h264_output === 'boolean') options.h264_output = values.h264_output
  return options
}
