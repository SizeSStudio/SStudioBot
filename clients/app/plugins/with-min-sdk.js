const { withGradleProperties } = require('@expo/config-plugins')

/** Keep Health Connect 1.1 compatible with the generated Android project. */
module.exports = function withMinSdk(config) {
  return withGradleProperties(config, (mod) => {
    const properties = mod.modResults
    const existing = properties.find((property) => property.type === 'property' && property.key === 'android.minSdkVersion')
    if (existing) {
      existing.value = '26'
    } else {
      properties.push({ type: 'property', key: 'android.minSdkVersion', value: '26' })
    }
    return mod
  })
}
