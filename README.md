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

HomeKit 中的“零冷水”开关会触发一次单次循环（模式 `1`）。默认 15 分钟后自动恢复云智慧循环（模式 `4`），开关自动关闭。可通过 `customConfig.hotWater.zeroColdWaterDurationMinutes` 设置计时，范围为 1-120 分钟。由于当前海尔设备数据未提供可确认的单次循环完成事件，该计时是完成判断的兜底方案，请根据实际管路循环时间调整。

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
      "zeroColdWaterMode": "4", // 单次循环结束后恢复的模式（当前实现固定恢复云智慧循环）
      "zeroColdWaterDurationMinutes": 15 // 单次循环计时，默认 15 分钟，可设置 1-120 分钟
    }
  }
}
