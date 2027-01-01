// 常用模型服务商的参数（接口地址与模型名），用于「一键填入」，省去到处找 Base URL
export const PROVIDERS = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-flash',
    models: [
      { value: 'deepseek-flash', label: 'deepseek-flash（默认：速度快、价格低，适合建档、匹配和写简历）' },
      { value: 'deepseek-v4-pro', label: 'deepseek-v4-pro（更强，复杂岗位匹配可以换这个）' },
    ],
    keyUrl: 'https://platform.deepseek.com/api_keys',
    note: 'DeepSeek 开放平台只显示 API Key，接口地址固定是 https://api.deepseek.com（末尾加不加 /v1 都行）。',
  },
];

export function providerById(id) {
  return PROVIDERS.find((p) => p.id === id) || null;
}
