# homebridge-plugin-haier-v2

## 2.6.16

### Patch Changes

- 34b6a43: Remove previously cached water flow status services from existing water heater accessories.

## 2.6.15

### Patch Changes

- 4326a03: Remove the read-only water flow status valve from water heater accessories.

## 2.6.14

### Patch Changes

- 1fbc7c8: Generate a fresh 32-character gateway client ID for each WebSocket connection and reuse it consistently for that connection's messages.

## 2.6.13

### Patch Changes

- 6beb1f8: Improve WebSocket handshake diagnostics, token recovery, and reconnect backoff.

## 2.6.12

### Patch Changes

- cbda01d: Treat an unavailable WebSocket command channel as a normal HTTP fallback, and propagate HTTP command failures instead of reporting false success.

## 2.6.11

### Patch Changes

- 4137796: Refresh the Haier cloud access token when the API returns business error 21018 or explicitly reports that the token does not exist or failed validation.

## 2.6.10

### Patch Changes

- be416c8: Fix WebSocket module interoperability in the bundled ESM and CommonJS plugin builds.

## 2.6.9

### Patch Changes

- 446c5fd: 修复海尔云连接断开后自动重连、Token 失效恢复及设备订阅恢复问题。

## 2.6.8

### Patch Changes

- 9a739f3: 将 HomeKit 空调的“自动”模式按键映射为海尔空调的“送风”模式。

## 2.6.7

### Patch Changes

- 将单次零冷水默认循环时长调整为 5 分钟
- 循环计时结束后自动关闭 HomeKit 开关并恢复云智慧（AI）循环模式
- 增加启动、计时结束及恢复状态日志

## 2.6.5

### Patch Changes

- 5c479b6: 适配海尔 2026.06 API 更新，`categoryGrouping` 类别名称调整：`空调` 更名为 `空气环境`，`冰冷` 更名为 `冰箱冷储`

## 2.6.4

### Patch Changes

- b32a6bb: 添加 homebridge 作为 peerDependencies

## 2.6.3

### Patch Changes

- 43c0d32: bump haier-iot version

## 2.6.2

### Patch Changes

- 4d3b93f: 更新 haier-iot 版本至 1.2.2，移除不必要的发现间隔逻辑

## 2.6.1

### Patch Changes

- 0dff7dd: bump haier-iot version

## 2.6.0

### Minor Changes

- 7da1fb1: 添加禁用设备功能以增强设备管理

## 2.5.0

### Minor Changes

- 156309a: 更新 haier-iot 版本至 1.2.0，调整相关类型和配置

### Patch Changes

- 1fe73ab: bump version

## 2.4.0

### Minor Changes

- f9c3aac: bump haier-iot version

## 2.3.0

### Minor Changes

- cbe7953: 迁移 API 逻辑到 haier-iot 并更新相关依赖

## 2.2.0

### Minor Changes

- 5b073fe: 使用 WebSocket 增强性能

## 2.1.1

### Patch Changes

- a640033: 优化配件的属性获取和状态管理逻辑

## 2.1.0

### Minor Changes

- 2dee234: 添加冰箱配件支持

## 2.0.0

### Major Changes

- b931457: 重构项目工程，修改包名 `@hb-haier/homebridge-plugin` 为 `homebridge-plugin-haier`
