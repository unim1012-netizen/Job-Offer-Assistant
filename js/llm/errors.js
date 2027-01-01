// 统一错误类型与用户可读文案（错误码见 API 文档 §1.3）
export const ERROR_COPY = {
  E_NO_KEY: '还没有配置模型 Key。到「设置与数据」填一个 OpenAI 兼容的 Key 和模型名后再试。',
  E_AUTH: '模型服务商拒绝了这次请求：Key 不对或没有该模型的权限（401/403）。',
  E_NOT_FOUND: '找不到这个模型或接口地址：请检查模型名与 Base URL（404）。',
  E_RATE_LIMIT: '被模型服务商限流了（429）。稍等十几秒再试，或换一个更轻的模型。',
  E_SERVER: '模型服务商暂时出错（5xx）。稍后再试。',
  E_NETWORK: '连不上模型服务商：检查网络、Base URL，或该服务是否允许浏览器直接调用（CORS）。',
  E_TIMEOUT: '模型响应超时（60 秒）。可以改用更小的模型，或减少一次发送的内容。',
  E_BAD_JSON: '模型返回的不是合法 JSON，重试一次仍失败。请再点一次，或换一个更稳的模型。',
  E_SCHEMA: '模型返回的格式不符合要求。请再试一次。',
  E_STORAGE: '浏览器本地存储不可用（可能是隐私模式或存储被禁用）。',
  E_QUOTA: '浏览器存储空间不足，请先导出数据并清理旧文件。',
  E_IMPORT_INVALID: '这个文件不是有效的导出包（可能被修改或不是本应用导出的）。',
  E_IMPORT_VERSION: '这个导出包的版本比当前应用新，请升级应用后再导入。',
  E_INVALID_STATE: '当前状态不允许这个操作。',
  E_NOT_FOUND_OBJ: '没有找到这条记录，可能已被删除。',
  E_BLOCKED: '操作被浏览器拦截了，请允许后重试。',
  E_DEMO: '示例模式下不调用模型；点右上角「回到我的档案」并配置好自己的 Key 后即可使用。',
};

export class AppError extends Error {
  constructor(code, message, extra = {}) {
    super(message || ERROR_COPY[code] || code);
    this.name = 'AppError';
    this.code = code;
    Object.assign(this, extra);
  }
}

export function friendlyError(e) {
  if (!e) return '出了点问题，请再试一次。';
  if (e.code && ERROR_COPY[e.code]) return ERROR_COPY[e.code];
  if (e.name === 'QuotaExceededError') return ERROR_COPY.E_QUOTA;
  if (e.name === 'ValidationError' || e.name === 'BundleError') return e.message;
  return e.message ? `出了点问题：${e.message}` : '出了点问题，请再试一次。';
}
