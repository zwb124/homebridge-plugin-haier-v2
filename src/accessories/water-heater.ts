import { isNumber } from '@shared';
import { type CharacteristicProps, type CharacteristicValue, Perms } from 'homebridge';
import { BaseAccessory } from './base';

export class WaterHeaterAccessory extends BaseAccessory {
  async init() {
    this.setServices('thermostat', this.platform.Service.Thermostat);

    //#region Thermostat
    this.services.thermostat
      .getCharacteristic(this.Characteristic.CurrentHeatingCoolingState)
      .onGet(this.getCurrentHeatingCoolingState.bind(this));

    this.services.thermostat
      .getCharacteristic(this.Characteristic.TargetHeatingCoolingState)
      .setProps({
        validValues: [
          this.Characteristic.TargetHeatingCoolingState.OFF,
          this.Characteristic.TargetHeatingCoolingState.HEAT,
        ],
      })
      .onGet(this.getCurrentHeatingCoolingState.bind(this)) // 与 CurrentHeatingCoolingState 保持一致
      .onSet(this.setTargetHeatingCoolingState.bind(this));

    this.services.thermostat
      .getCharacteristic(this.Characteristic.CurrentTemperature)
      .onGet(this.getTargetTemperature.bind(this)); // 与 TargetTemperature 保持一致

    this.services.thermostat
      .getCharacteristic(this.Characteristic.TargetTemperature)
      .setProps({ ...this.targetTemperatureProps })
      .onGet(this.getTargetTemperature.bind(this))
      .onSet(this.setTargetTemperature.bind(this));

    this.services.thermostat
      .getCharacteristic(this.Characteristic.TemperatureDisplayUnits)
      .onGet(() => this.Characteristic.TemperatureDisplayUnits.CELSIUS);
    //#endregion

    if (this.getPropertyValue<number>('zeroColdWaterFuncExist')) {
      this.setServices('switch', this.platform.Service.Switch, '零冷水');

      this.services.switch
        .getCharacteristic(this.Characteristic.On)
        .onGet(this.getZeroColdWaterStatus.bind(this))
        .onSet(this.setZeroColdWaterStatus.bind(this));
    }

    if (this.deviceProperties.flowStatus) {
      this.setServices('flowStatus', this.platform.Service.Valve, '水流状态');
      this.services.flowStatus
        .getCharacteristic(this.Characteristic.Active)
        .setProps({ perms: [Perms.PAIRED_READ] })
        .onGet(() =>
          this.getPropertyValue<boolean>('flowStatus')
            ? this.Characteristic.Active.ACTIVE
            : this.Characteristic.Active.INACTIVE,
        );

      this.services.flowStatus
        .getCharacteristic(this.Characteristic.InUse)
        .onGet(() =>
          this.getPropertyValue<boolean>('flowStatus')
            ? this.Characteristic.InUse.IN_USE
            : this.Characteristic.InUse.NOT_IN_USE,
        );
    }

    // 如果 Homebridge 在单次循环期间重启，按持久化的开始时间恢复计时。
    if (this.oneShotState) this.scheduleOneShotCompletion();
  }

  onDevDigitalModelUpdate() {
    const thermostatService = this.services.thermostat;

    if (!thermostatService) {
      return;
    }
    if (isNumber(this.targetTemperature)) {
      thermostatService
        .getCharacteristic(this.Characteristic.TargetTemperature)
        .setProps({ ...this.targetTemperatureProps })
        .updateValue(this.targetTemperature);

      thermostatService.getCharacteristic(this.Characteristic.CurrentTemperature).updateValue(this.targetTemperature);
    }

    if (this.getPropertyValue<number>('zeroColdWaterFuncExist')) {
      this.services.switch?.getCharacteristic(this.Characteristic.On).updateValue(this.getZeroColdWaterStatus());
    }
  }

  private get onOffStatus() {
    return this.getPropertyValue<boolean>('onOffStatus');
  }

  private get targetTemperature() {
    return this.getPropertyValue<number>('targetTemp');
  }

  private get targetTemperatureProps():
    | Pick<CharacteristicProps, 'minValue' | 'maxValue' | 'minStep' | 'validValueRanges'>
    | undefined {
    const valueRange = this.deviceProperties.targetTemp?.valueRange;
    if (!valueRange || valueRange.type !== 'STEP' || !valueRange.dataStep) {
      return undefined;
    }
    const minValue = Number.parseFloat(valueRange.dataStep.minValue);
    const maxValue = Number.parseFloat(valueRange.dataStep.maxValue);
    const minStep = Number.parseFloat(valueRange.dataStep.step);
    return {
      minValue,
      maxValue,
      minStep,
      validValueRanges: [minValue, maxValue] as CharacteristicProps['validValueRanges'],
    };
  }

  getCurrentHeatingCoolingState() {
    return this.onOffStatus
      ? this.Characteristic.CurrentHeatingCoolingState.HEAT
      : this.Characteristic.CurrentHeatingCoolingState.OFF;
  }

  setTargetHeatingCoolingState(value: CharacteristicValue) {
    return this.sendCommands({ onOffStatus: (!!value).toString() });
  }

  getTargetTemperature() {
    return this.targetTemperature;
  }

  setTargetTemperature(value: CharacteristicValue) {
    const { minValue = 0, maxValue = 100 } = this.targetTemperatureProps ?? {};
    const targetTemp = Math.min(Math.max(Number.parseFloat(value.toString()), minValue), maxValue).toString();
    return this.sendCommands({ targetTemp });
  }

  /**
   * HomeKit 开关只代表“单次循环任务”，不代表 AI 循环模式是否开启。
   * 海尔的 1 为单次循环，4 为云智慧循环（AI）。
   */
  private get oneShotState() {
    return this.accessory.context.zeroColdWaterOneShot;
  }

  private oneShotTimer?: ReturnType<typeof setTimeout>;

  private get oneShotDurationMs() {
    const configured = this.platform.config.customConfig?.hotWater?.zeroColdWaterDurationMinutes;
    const minutes = Number.isFinite(configured) ? Number(configured) : 5;
    return Math.min(Math.max(minutes, 1), 120) * 60_000;
  }

  getZeroColdWaterStatus() {
    return this.oneShotState?.phase === 'running';
  }

  async setZeroColdWaterStatus(value: CharacteristicValue) {
    if (value) {
      if (this.oneShotState) return;
      this.accessory.context.zeroColdWaterOneShot = {
        startedAt: Date.now(),
        durationMs: this.oneShotDurationMs,
        phase: 'running',
      };
      this.platform.api.updatePlatformAccessories([this.accessory]);
      try {
        await this.sendCommands({ zeroColdWaterStatus: '1' });
        this.platform.log.info(
          `已启动单次零冷水循环，计划 ${Math.round(this.oneShotDurationMs / 60_000)} 分钟后恢复云智慧（AI）模式：`,
          this.accessory.displayName,
        );
        this.scheduleOneShotCompletion();
      } catch (error) {
        delete this.accessory.context.zeroColdWaterOneShot;
        this.platform.api.updatePlatformAccessories([this.accessory]);
        this.services.switch?.getCharacteristic(this.Characteristic.On).updateValue(false);
        throw error;
      }
      return;
    }

    if (this.oneShotTimer) {
      clearTimeout(this.oneShotTimer);
      this.oneShotTimer = undefined;
    }
    if (this.oneShotState) {
      await this.completeOneShot();
    }
  }

  private scheduleOneShotCompletion() {
    if (this.oneShotTimer) clearTimeout(this.oneShotTimer);
    const state = this.oneShotState;
    if (!state) return;
    const remaining = state.phase === 'restoring' ? 0 : state.startedAt + state.durationMs - Date.now();
    if (remaining <= 0) {
      void this.completeOneShot();
      return;
    }
    this.oneShotTimer = setTimeout(() => {
      void this.completeOneShot();
    }, remaining);
  }

  private async completeOneShot() {
    if (this.oneShotTimer) {
      clearTimeout(this.oneShotTimer);
      this.oneShotTimer = undefined;
    }
    const state = this.oneShotState;
    if (!state) return;
    state.phase = 'restoring';
    this.platform.log.info('单次零冷水循环计时结束，开始恢复云智慧（AI）模式：', this.accessory.displayName);
    this.platform.api.updatePlatformAccessories([this.accessory]);
    this.services.switch?.getCharacteristic(this.Characteristic.On).updateValue(false);
    try {
      // 单次循环结束后恢复云智慧（AI）循环模式。
      await this.sendCommands({ zeroColdWaterStatus: '4' });
      delete this.accessory.context.zeroColdWaterOneShot;
      this.platform.api.updatePlatformAccessories([this.accessory]);
      this.platform.log.info('热水器单次零冷水循环计时结束，已恢复云智慧（AI）循环模式：', this.accessory.displayName);
    } catch (error) {
      // 避免因网络瞬断而丢失恢复动作；保留恢复阶段，后续事件/重启时重试。
      this.platform.api.updatePlatformAccessories([this.accessory]);
      this.oneShotTimer = setTimeout(() => void this.completeOneShot(), 60_000);
      this.platform.log.error('恢复热水器云智慧（AI）零冷水模式失败，60 秒后重试：', this.accessory.displayName, error);
    }
  }
}

