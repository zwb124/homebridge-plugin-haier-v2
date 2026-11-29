<p align="center">

<img src="https://raw.githubusercontent.com/homebridge/branding/latest/logos/homebridge-wordmark-logo-vertical.png" width="150">

</p>

# 海尔智家 Homebridge 插件（v2）

将海尔智家设备接入 Apple HomeKit。当前版本由 `zwb124` 独立维护和持续开发，后续功能更新、问题修复及 npm 发布均以本仓库为准。

本项目基于上游 Homebridge 海尔插件继续开发。虽然 GitHub 保留 Fork 来源标识，但本项目不会自动同步上游代码，也不会自动合并上游更新。

- GitHub 仓库：[zwb124/homebridge-plugin-haier-v2](https://github.com/zwb124/homebridge-plugin-haier-v2)
- npm 包：[homebridge-plugin-haier-v2](https://www.npmjs.com/package/homebridge-plugin-haier-v2)

## 支持的设备

目前支持以下设备类型，具体型号及功能以实际设备和测试结果为准：

- [x] **空调**：已测试卡萨帝壁挂空调、海尔风管机。其他型号欢迎反馈。
- [x] **热水器**：支持海尔热水器接入及零冷水控制。
- [x] **冰箱**

后续将根据实际设备和开发情况逐步扩展支持范围。

## 安装

可以在 Homebridge Config UI X 的插件页面搜索并安装：

`homebridge-plugin-haier-v2`

也可以在 Homebridge 所在环境中通过 npm 安装：

```bash
npm install -g homebridge-plugin-haier-v2
```

安装后，在 Homebridge 配置中添加海尔账号及家庭信息。

## 热水器零冷水功能

当热水器支持零冷水功能时，插件会在 Apple Home / HomeKit 中添加一个名为 **“零冷水”** 的开关。这个开关表示“单次循环任务是否正在执行”，**不是**用来显示或长期控制云智慧（AI）循环模式的状态。

### 开关使用方法

- **打开开关**：启动一次零冷水循环。插件向热水器发送单次循环指令，开关保持打开，并开始倒计时。
- **等待自动结束**：默认运行 **5 分钟**。倒计时结束后，插件自动关闭 HomeKit 开关，并向热水器发送指令，恢复云智慧（AI）循环模式。
- **提前关闭开关**：如果不想继续等待，可以手动关闭“零冷水”开关。插件会立即结束本次单次循环任务、关闭开关，并尝试恢复云智慧（AI）循环模式。
- **重复打开**：单次任务正在执行时，重复的开启请求不会启动另一轮循环。

### 循环时长设置

默认单次循环时长为 **5 分钟**。可在 Homebridge 配置的 `customConfig.hotWater.zeroColdWaterDurationMinutes` 中修改，允许设置 **1–120 分钟**。例如设置为 `3`，表示每次打开开关后运行 3 分钟再自动结束。

### 特别说明

- HomeKit 开关只反映单次循环任务状态；开关关闭后，热水器仍可能处于云智慧（AI）循环模式。
- 目前设备上报的数据中尚未找到可可靠判断单次循环完成的状态事件，因此插件使用配置的时长作为任务结束依据。可根据家中管路长度和实际出热水时间调整时长。
- 如果 Homebridge 在单次循环期间重启，插件会根据保存的任务开始时间和时长继续计时。
- 计时结束或手动关闭后，如果恢复云智慧（AI）模式时遇到网络或设备通信错误，插件会保留恢复任务，并每隔 **60 秒**自动重试。
- 如果启动单次循环指令发送失败，插件会取消本次任务并将 HomeKit 开关恢复为关闭状态。

## 自定义配置

以下为配置示例。请将账号、密码和家庭 ID 替换为自己的信息：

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
      "zeroColdWaterDurationMinutes": 5 // 零冷水单次循环计时，默认 5 分钟，可设置 1–120 分钟
    }
  }
}
```

## 问题反馈与功能建议

如果遇到设备无法识别、功能异常或希望支持新的设备型号，欢迎在本仓库提交 [Issue](https://github.com/zwb124/homebridge-plugin-haier-v2/issues)。

本项目的代码修改和版本发布以本仓库及 npm 包 `homebridge-plugin-haier-v2` 为准。
