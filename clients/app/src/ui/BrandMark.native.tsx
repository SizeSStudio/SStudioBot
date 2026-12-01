// Native fallback brand mark (avoids adding react-native-svg to Android builds).
import { Text, View } from 'react-native'

export function BrandMark({ size = 28 }: { size?: number }) {
  const radius = Math.max(6, Math.round(size * 0.24))
  return (
    <View
      className="bg-secondary border border-border items-center justify-center shrink-0"
      style={{ width: size, height: size, borderRadius: radius }}
    >
      <Text
        className="text-primary font-semibold tracking-tight"
        style={{ fontSize: Math.max(10, Math.round(size * 0.44)), lineHeight: Math.round(size * 0.52) }}
      >
        ut
      </Text>
    </View>
  )
}
