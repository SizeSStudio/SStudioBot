// Android: photograph a paper report. The camera is asked for only when I tap 拍一张; the photo is held as base64 in
// memory until it's sent (never saved to the gallery). 待测（手机）。
import { useRef, useState } from 'react'
import { View } from 'react-native'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { Btn, Row } from '../ui/kit.tsx'
import { b64Source, type UploadSource } from '../w5/upload.ts'

export function Photo({ onShot }: { onShot: (s: UploadSource) => void }) {
  const [perm, ask] = useCameraPermissions()
  const [on, setOn] = useState(false)
  const cam = useRef<CameraView>(null)
  if (!on) return <Btn label="拍一张" testID="body-photo" onPress={() => void (perm?.granted ? Promise.resolve(perm) : ask()).then((p) => setOn(!!p?.granted))} />
  return (
    <View className="gap-2">
      <View className="h-96 rounded-lg overflow-hidden"><CameraView ref={cam} style={{ flex: 1 }} facing="back" /></View>
      <Row>
        <Btn variant="primary" label="拍" onPress={() => void cam.current?.takePictureAsync({ base64: true, quality: 0.7, skipProcessing: false }).then((p) => {
          setOn(false)
          if (p?.base64) onShot(b64Source(`report-${Date.now()}.jpg`, 'image/jpeg', p.base64))
        })} />
        <Btn variant="ghost" label="算了" onPress={() => setOn(false)} />
      </Row>
    </View>
  )
}
