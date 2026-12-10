import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'

const android = 'android/app/src/main'
const java = android + '/java/io/github/n3me5is/chatboxvenice'
const manifestPath = android + '/AndroidManifest.xml'
const activityPath = java + '/MainActivity.java'
const manifest = readFileSync(manifestPath, 'utf8')
const activity = readFileSync(activityPath, 'utf8')
const service = '<service android:name=".GenerationBackgroundService" android:exported="false" android:stopWithTask="true" android:foregroundServiceType="dataSync" />'
const plugin = 'registerPlugin(GenerationBackgroundPlugin.class);'
if (!manifest.includes('</application>') || !activity.includes('registerPlugin(KnowledgeIndexingBackgroundPlugin.class);')) {
  throw new Error('Apply the fork Android configuration before installing the generation service')
}
for (const name of ['GenerationBackgroundPlugin.java', 'GenerationBackgroundService.java']) {
  copyFileSync('native/android/' + name, java + '/' + name)
}
if (!manifest.includes('android:name=".GenerationBackgroundService"')) {
  writeFileSync(manifestPath, manifest.replace('</application>', service + '</application>'))
}
if (!activity.includes(plugin)) {
  writeFileSync(activityPath, activity.replace('    super.onCreate(savedInstanceState);', '    ' + plugin + '\n    super.onCreate(savedInstanceState);'))
}
