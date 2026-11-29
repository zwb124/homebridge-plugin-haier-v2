<p align="center">

<img src="https://raw.githubusercontent.com/homebridge/branding/latest/logos/homebridge-wordmark-logo-vertical.png" width="150">

</p>

# 海尔智家 Homebridge 插件

目前支持的设备：

- [x] 空调（经过测试的有卡萨帝的壁挂空调和海尔的风管机，如果有不支持的型号可以提 issue）
- [x] 热水器 (感谢 [@zwb124](https://github.com/zwb124) 提供设备支持)
- [x] 冰箱

计划支持的设备：

- [ ] 更多……

## 热水器零冷水开关

HomeKit 中的“零冷水”开关代表一次性循环任务：打开时触发单次循环（模式 `1`），默认计时 5 分钟后自动关闭开关，并恢复云智慧（AI）循环模式（模式 `4`）。可通过 `customConfig.hotWater.zeroColdWaterDurationMinutes` 自定义计时时长，范围为 1-120 分钟。当前设备数据尚未提供可确认的单次循环完成事件，因此插件以计时作为结束依据；建议根据实际管路循环时间调整。Homebridge 重启后会根据已保存的任务状态继续计时或重试恢复。

## 自定义配置

```jsonc
{
  "name": "homebridge-plugin-haier",
  "platform": "HaierHomebridgePlugin",
  "username": "你的海尔账号",
  "password": "你的海尔密码",
  "familyId": "你的家庭 ID",
  "disabledDevices": [], // 禁用的设备 ID
  "customConfig": {
    "hotWater": {
      "zeroColdWaterDurationMinutes": 5 // 单次循环计时，默认 5 分钟，可设置 1-120 分钟
    }
  }
}
