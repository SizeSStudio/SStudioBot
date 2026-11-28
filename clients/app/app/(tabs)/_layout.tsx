// The six parts of §触6.1: 对话 · 办 · 读 · 参 · 觉 · 改. 线程, 等你 and 任务 (W3, W4) stay as routes and open from 办 (and
// 等你 N from the top of 对话); 它自己 is top right.
import { Tabs } from 'expo-router'

export default function TabsLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" options={{ title: '对话', tabBarIcon: () => null }} />
      <Tabs.Screen name="ban" options={{ title: '办', tabBarIcon: () => null }} />
      <Tabs.Screen name="du" options={{ title: '读', tabBarIcon: () => null }} />
      <Tabs.Screen name="can" options={{ title: '参', tabBarIcon: () => null }} />
      <Tabs.Screen name="jue" options={{ title: '觉', tabBarIcon: () => null }} />
      <Tabs.Screen name="gai" options={{ title: '改', tabBarIcon: () => null }} />
      <Tabs.Screen name="threads" options={{ title: '线程', href: null }} />
      <Tabs.Screen name="waiting" options={{ title: '等你', href: null }} />
      <Tabs.Screen name="tasks" options={{ title: '任务', href: null }} />
    </Tabs>
  )
}
