import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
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

  // Haier gateway sessions use a fresh 32-character ID for each WebSocket connection.
  #agClientId = '';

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
      let connected = false;
      for (let handshakeAttempt = 0; handshakeAttempt < 2 && !connected; handshakeAttempt++) {
        // Keep the HTTP API clientId stable, but avoid reusing a stale gateway session ID.
        this.#agClientId = randomBytes(16).toString('hex');
        const url = await this.#httpAPI.getWssUrl(this.#agClientId);
        if (this.#shutdown) return;
        if (!url) throw new Error('获取 WebSocket 地址失败');

        this.#ws = new WebSocket(url);
        try {
          await this.#openWebSocket(this.#ws);
          connected = true;
        } catch (error) {
          if (handshakeAttempt === 0 &&
            error instanceof WebSocketHandshakeError &&
            isAuthenticationHandshakeFailure(error)) {
            this.#logger.warn(
              `海尔云 WebSocket 握手返回认证错误（HTTP ${error.statusCode}），尝试刷新 Token 后重连一次`,
            );
            await this.#httpAPI.refreshAccessToken();
            continue;
          }
          throw error;
        }
      }
      if (!connected) throw new Error('WebSocket 握手未能建立');
      if (this.#state.subscribedDevices.length) {
        await this.sendMessage('BoundDevs', { devs: this.#state.subscribedDevices });
        this.#logger.info('已恢复设备订阅:', this.#state.subscribedDevices);
      }
      this.#state.reconnectAttempts = 0;
    })().catch((error) => {
      this.#logger.error('WebSocket 连接或恢复订阅失败:', safeErrorDetails(error));
      // A socket that opened but failed during subscription must not be reused
      // by the next connect() call as if it were fully recovered.
      try {
        this.#ws?.terminate();
      } catch (terminateError) {
        this.#logger.error('终止异常 WebSocket 失败:', safeErrorDetails(terminateError));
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
          agClientId: this.#agClientId,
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
    ws.on('error', (error: Error & { code?: string }) => {
      if (ws.readyState !== WebSocket.CONNECTING) {
        this.#logger.error('WebSocket 运行时错误:', safeErrorDetails(error));
      }
    });
    ws.on('close', (code: number, reason: Buffer) => {
      const reasonText = redactSensitiveText(reason.toString('utf8').slice(0, 512));
      this.#logger.warn('WebSocket 已关闭:', { code, reason: reasonText });
      this.#scheduleReconnect();
    });
  }

  #openWebSocket(ws: WebSocket): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        ws.removeListener('open', onOpen);
        ws.removeListener('error', onError);
        ws.removeListener('unexpected-response', onUnexpectedResponse);
        if (error) reject(error);
        else resolve();
      };
      const timeout = setTimeout(() => finish(new Error('WebSocket 连接超时')), 15000);
      const onOpen = () => {
        this.#logger.info('WebSocket 已建立，准备恢复设备订阅');
        finish();
      };
      const onError = (error: Error & { code?: string; cause?: unknown }) => {
        this.#logger.error('WebSocket 握手/连接错误:', safeErrorDetails(error));
        finish(error);
      };
      const onUnexpectedResponse = (_request: unknown, response: IncomingMessage) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        response.on('data', (chunk: Buffer | string) => {
          if (totalBytes >= 4096) return;
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          const remaining = 4096 - totalBytes;
          chunks.push(buffer.subarray(0, remaining));
          totalBytes += Math.min(buffer.length, remaining);
        });
        response.once('end', () => {
          const body = redactSensitiveText(Buffer.concat(chunks).toString('utf8'));
          const statusCode = response.statusCode ?? 0;
          const statusMessage = response.statusMessage ?? '';
          const contentType = response.headers['content-type'];
          const requestId = response.headers['x-request-id'] ?? response.headers['trace-id'];
          this.#logger.error('海尔云 WebSocket 握手被服务器拒绝:', {
            statusCode,
            statusMessage,
            ...(typeof contentType === 'string' ? { contentType } : {}),
            ...(typeof requestId === 'string' ? { requestId } : {}),
            responseBody: body.slice(0, 4096),
            bodyTruncated: totalBytes >= 4096,
          });
          finish(new WebSocketHandshakeError(
            `WebSocket 握手被拒绝：HTTP ${statusCode} ${statusMessage}`.trim(),
            statusCode,
            body,
          ));
          ws.terminate();
        });
        response.once('error', (error) => {
          this.#logger.warn('读取 WebSocket 握手拒绝响应失败:', safeErrorDetails(error));
          finish(new WebSocketHandshakeError(
            `WebSocket 握手被拒绝：HTTP ${response.statusCode ?? 0}`,
            response.statusCode ?? 0,
            '',
          ));
          ws.terminate();
        });
        response.resume();
      };
      ws.once('open', onOpen);
      ws.once('error', onError);
      ws.once('unexpected-response', onUnexpectedResponse);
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

class WebSocketHandshakeError extends Error {
  constructor(message: string, readonly statusCode: number, readonly responseBody: string) {
    super(message);
    this.name = 'WebSocketHandshakeError';
  }
}

function redactSensitiveText(value: string): string {
  return value
    .replace(/([?&]token=)[^&\s]*/gi, '$1[REDACTED]')
    .replace(/("?(?:accessToken|token)"?\s*:\s*")[^"]*(")/gi, '$1[REDACTED]$2');
}

function safeErrorDetails(error: unknown) {
  if (!(error instanceof Error)) return { message: redactSensitiveText(String(error)) };
  const candidate = error as Error & { code?: string; cause?: unknown };
  return {
    name: candidate.name,
    message: redactSensitiveText(candidate.message),
    ...(candidate.code ? { code: candidate.code } : {}),
    ...(candidate.cause instanceof Error
      ? { cause: { name: candidate.cause.name, message: redactSensitiveText(candidate.cause.message) } }
      : {}),
  };
}

function isAuthenticationHandshakeFailure(error: WebSocketHandshakeError): boolean {
  if (error.statusCode === 401) return true;
  if (error.statusCode !== 403) return false;
  return /21018|token|令牌/i.test(error.responseBody) &&
    /invalid|expired|失效|过期|无效|不存在|未通过.*验证|认证/i.test(error.responseBody);
}
