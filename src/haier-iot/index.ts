import { randomBytes } from 'node:crypto';
import EventEmitter from 'node:events';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { type MessageEvent, WebSocket } from 'ws';
import { RECONNECT_BASE_DELAY_MS, RECONNECT_MAX_DELAY_MS } from './constants';
import { DiskMap } from './disk-map';
import { HaierHttp } from './http';
import { DevDigitalModelSchema, GenMsgDownSchema, WebSocketMessageSchema } from './schema';
import type { CommandParams, DevDigitalModel, Options, WebSocketMessage } from './types';
import { generateCommandArgs, generateSequenceId, inspectToString, safeJsonParse } from './utils';

export type { DeviceInfo, DevDigitalModel, DevDigitalModelProperty, CommandParams } from './types';

interface HaierApiEvents {
  devDigitalModelUpdate: [deviceId: string, devDigitalModel: DevDigitalModel];
}

interface WebSocketState {
  isConnecting: boolean;
  subscribedDevices: string[];
  heartbeatInterval?: NodeJS.Timeout;
  reconnectAttempts: number;
}

export class HaierIoT extends EventEmitter<HaierApiEvents> {
  #httpAPI!: HaierHttp;

  #_ws!: WebSocket;

  #digitalModelCache!: DiskMap<DevDigitalModel>;

  #connectPromise?: Promise<void>;

  #reconnectTimer?: NodeJS.Timeout;

  #shutdown = false;

  #state: WebSocketState = {
    isConnecting: false,
    subscribedDevices: [],
    reconnectAttempts: 0,
  };

  constructor(options: Options) {
    super();
    this.#httpAPI = new HaierHttp(options);
    this.#digitalModelCache = new DiskMap<DevDigitalModel>(path.resolve(this.#httpAPI.storageDir, 'digital-model'));
  }

  get #ws() {
    return this.#_ws;
  }

  set #ws(ws: WebSocket) {
    this.#cleanupWebSocket();
    this.#_ws = ws;
    this.#setupWebSocket(ws);
  }

  get #logger() {
    return this.#httpAPI.logger;
  }

  async login() {
    await this.#httpAPI.login();
  }

  async getFamilyList() {
    try {
      const familyList = await this.#httpAPI.getFamilyList();
      return familyList;
    } catch (error) {
      return [];
    }
  }

  async getDevicesByFamilyId(familyId: string) {
    try {
      const devices = await this.#httpAPI.getDevicesByFamilyId(familyId);
      return devices;
    } catch (error) {
      return [];
    }
  }

  async connect() {
    if (this.#shutdown) return;
    if (this.#ws?.readyState === WebSocket.OPEN) return;
    if (this.#connectPromise) return this.#connectPromise;

    this.#connectPromise = (async () => {
      const url = await this.#httpAPI.getWssUrl();
      if (this.#shutdown) return;
      if (!url) throw new Error('获取 WebSocket 地址失败');

      this.#ws = new WebSocket(url);
      await new Promise<void>((resolve, reject) => {
        const ws = this.#ws;
        const timeout = setTimeout(() => {
          ws.removeListener('open', onOpen);
          ws.removeListener('error', onError);
          reject(new Error('WebSocket 连接超时'));
        }, 15000);
        const onOpen = () => {
          clearTimeout(timeout);
          this.#logger.info('WebSocket 已建立，准备恢复设备订阅');
          resolve();
        };
        const onError = (error: Error) => {
          clearTimeout(timeout);
          reject(error);
        };
        ws.once('open', onOpen);
        ws.once('error', onError);
      });
      if (this.#state.subscribedDevices.length) {
        await this.sendMessage('BoundDevs', { devs: this.#state.subscribedDevices });
        this.#logger.info('已恢复设备订阅:', this.#state.subscribedDevices);
      }
      this.#state.reconnectAttempts = 0;
    })().catch((error) => {
      this.#logger.error('WebSocket 连接或恢复订阅失败:', error);
      // A socket that opened but failed during subscription must not be reused
      // by the next connect() call as if it were fully recovered.
      try {
        this.#ws?.terminate();
      } catch (terminateError) {
        this.#logger.error('终止异常 WebSocket 失败:', terminateError);
      }
      setTimeout(() => this.#scheduleReconnect(), 0);
      throw error;
    }).finally(() => {
      this.#connectPromise = undefined;
    });
    return this.#connectPromise;
  }

  async disconnect() {
    this.#shutdown = true;
    if (this.#reconnectTimer) clearTimeout(this.#reconnectTimer);
    if (this.#state.heartbeatInterval) clearInterval(this.#state.heartbeatInterval);
    this.#cleanupWebSocket();
  }

  async sendMessage(topic: string, content: Record<string, unknown>) {
    const { success, data, error } = WebSocketMessageSchema.safeParse({ topic, content });
    if (!success) {
      this.#logger.error('WebSocket 消息格式错误:', error);
      return;
    }

    if (!this.#ws || this.#ws.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket 连接未建立');
    }

    await new Promise<void>((resolve, reject) => {
      this.#ws.send(
        JSON.stringify({
          agClientId: this.#httpAPI.clientId,
          ...data,
        }),
        (err) => {
          if (err) reject(err);
          else resolve();
        },
      );
    });

    this.#logger.info('⬆️', `[${topic}]`, inspectToString(content));
  }

  async subscribeDevices(deviceIds: string[]) {
    this.#state.subscribedDevices = [...new Set(deviceIds)];
    if (this.#ws?.readyState !== WebSocket.OPEN) {
      this.#logger.info('WebSocket 尚未连接，设备订阅将在连接恢复后自动发送');
      return;
    }
    await this.sendMessage('BoundDevs', { devs: this.#state.subscribedDevices });
  }

  async getDevDigitalModel(deviceId: string, forceUpdate = false) {
    if (this.#digitalModelCache.has(deviceId) && !forceUpdate) {
      return this.#digitalModelCache.get(deviceId);
    }
    const devDigitalModel = await this.#httpAPI.getDevDigitalModel(deviceId);
    if (devDigitalModel) {
      this.#devDigitalModelUpdate(deviceId, devDigitalModel);
    }
    return devDigitalModel;
  }

  async sendCommands(deviceId: string, commands: CommandParams[]) {
    try {
      if (!this.#ws || this.#ws.readyState !== WebSocket.OPEN) {
        throw new Error('WebSocket 连接未建立');
      }
      const { sn, commandList } = generateCommandArgs(deviceId, commands);

      await this.sendMessage('BatchCmdReq', {
        sn,
        trace: randomBytes(16).toString('hex'),
        data: commandList,
      });

      const digitalModel = this.#digitalModelCache.get(deviceId);
      if (!digitalModel) {
        return;
      }
      commandList.forEach((command) => {
        Object.entries(command.cmdArgs).forEach(([key, value]) => {
          const property = digitalModel.attributes.find((item) => item.name === key);
          if (property && 'value' in property) {
            property.value = value;
          }
        });
      });
      this.#devDigitalModelUpdate(deviceId, digitalModel);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.#logger.warn('WebSocket 指令通道不可用，改用 HTTP API 发送：', reason);
      try {
        await this.#httpAPI.sendCommands(deviceId, commands);
        this.#logger.info('HTTP API 指令发送成功');
      } catch (httpError) {
        this.#logger.error('WebSocket 和 HTTP API 指令发送均失败:', httpError);
        throw httpError;
      }
    }
  }

  #setupWebSocket(ws: WebSocket) {
    ws.addEventListener('open', this.#heartbeat.bind(this));
    ws.addEventListener('message', this.#handleMessage.bind(this));
    ws.addEventListener('error', (event) => this.#logger.error('WebSocket error:', event));
    ws.addEventListener('close', (event) => {
      this.#logger.error('WebSocket closed:', event);
      this.#scheduleReconnect();
    });
  }

  #cleanupWebSocket() {
    if (this.#state.heartbeatInterval) {
      clearInterval(this.#state.heartbeatInterval);
    }
    if (this.#ws) {
      try {
        this.#ws.removeAllListeners();
        this.#ws.close();
      } catch (error) {
        this.#logger.error('WebSocket 关闭失败:', error);
      }
    }
  }

  #scheduleReconnect() {
    if (this.#shutdown || this.#reconnectTimer) return;
    if (this.#connectPromise) {
      void this.#connectPromise.then(
        () => {
          if (this.#ws?.readyState !== WebSocket.OPEN) this.#scheduleReconnect();
        },
        () => this.#scheduleReconnect(),
      );
      return;
    }
    const attempt = ++this.#state.reconnectAttempts;
    const delay = Math.min(RECONNECT_BASE_DELAY_MS * 2 ** Math.min(attempt - 1, 5), RECONNECT_MAX_DELAY_MS);
    this.#logger.warn(`将在 ${Math.round(delay / 1000)} 秒后尝试恢复海尔云连接（第 ${attempt} 次）`);
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = undefined;
      void this.connect().catch(() => undefined);
    }, delay);
  }

  async #reconnectWebSocket() {
    this.#scheduleReconnect();
  }

  #heartbeat() {
    if (this.#state.heartbeatInterval) {
      clearInterval(this.#state.heartbeatInterval);
    }
    this.#state.heartbeatInterval = setInterval(async () => {
      try {
        await this.sendMessage('HeartBeat', {
          sn: generateSequenceId(),
          duration: 0,
        });
      } catch (error) {
        this.#logger.error('心跳消息发送失败，准备重建 WebSocket 连接', error);
        this.#ws?.terminate();
        await this.#reconnectWebSocket();
      }
    }, 60 * 1000);
  }

  #handleMessage(event: MessageEvent) {
    const resp = safeJsonParse<WebSocketMessage>(event.data.toString());
    if (!resp) {
      this.#logger.error('WebSocket 消息解析失败:', event.data);
      return;
    }
    const { success, data, error } = WebSocketMessageSchema.safeParse(resp);
    if (!success) {
      this.#logger.error('WebSocket 消息解析失败:', error);
      return;
    }
    this.#logger.info('⬇️', `[${data.topic}]`);

    switch (data.topic) {
      case 'HeartBeatAck':
        this.#logger.info('💓', data.content);
        break;
      case 'GenMsgDown':
        this.#handleGenMsgDown(data.content);
        break;
      default:
        this.#logger.debug('Unhandled WebSocket message:', data);
        break;
    }
  }

  #handleGenMsgDown(content: unknown) {
    const { success, data, error } = GenMsgDownSchema.safeParse(content);
    if (!success) {
      this.#logger.error('GenMsgDown 解析失败:', error);
      return;
    }
    try {
      if (data.businType === 'DigitalModel') {
        const parsedBase64Data = safeJsonParse<{ args: string; dev: string }>(
          Buffer.from(data.data, 'base64').toString('utf-8'),
        );
        if (!parsedBase64Data) {
          return;
        }
        const argsBuffer = Buffer.from(parsedBase64Data.args, 'base64');
        const decompressedData = gunzipSync(argsBuffer).toString('utf-8');
        const parsedDigitalModel = safeJsonParse<DevDigitalModel>(decompressedData);
        const validatedDigitalModel = DevDigitalModelSchema.safeParse(parsedDigitalModel);
        if (!validatedDigitalModel.success) {
          this.#logger.error('DigitalModel 解析失败:', validatedDigitalModel.error);
          return;
        }
        this.#devDigitalModelUpdate(parsedBase64Data.dev, validatedDigitalModel.data);
      }
    } catch (error) {
      this.#logger.error('GenMsgDown 解析失败:', error);
    }
  }

  #devDigitalModelUpdate(deviceId: string, devDigitalModel: DevDigitalModel) {
    this.#digitalModelCache.set(deviceId, devDigitalModel);
    this.emit('devDigitalModelUpdate', deviceId, devDigitalModel);
  }
}

export default HaierIoT;
