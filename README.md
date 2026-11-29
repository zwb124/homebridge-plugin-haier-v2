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

HomeKit 中的“零冷水”开关采用**单次循环任务**逻辑：

1. 打开开关后，插件发送单次循环指令（模式 `1`）。
2. 默认计时 **5 分钟**。
3. 计时结束后，插件自动关闭 HomeKit 开关，并发送恢复云智慧（AI）循环模式的指令（模式 `4`）。

可通过 `customConfig.hotWater.zeroColdWaterDurationMinutes` 自定义计时时长，范围为 **1–120 分钟**。

> 目前设备上报的数据中尚未找到可可靠判断单次循环完成的状态事件，因此暂以设定时长作为任务结束依据。建议结合实际管路长度和循环时间调整。若 Homebridge 在任务执行期间重启，插件会根据保存的任务状态继续计时；恢复云智慧模式失败时会定时重试。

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
