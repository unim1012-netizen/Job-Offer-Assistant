// DeepSeek 适配单测：接口地址归一化、请求体关闭思考模式（node tests/deepseek.test.mjs）
import assert from 'node:assert/strict';
import { normalizeEndpoint, buildChatBody } from '../js/llm/client.js';
import { providerById } from '../js/llm/providers.js';

const ds = providerById('deepseek');
assert.equal(ds.baseUrl, 'https://api.deepseek.com');
assert.ok(ds.models.some((m) => m.value === 'deepseek-flash'));
assert.ok(ds.models.some((m) => m.value === 'deepseek-v4-pro'));

assert.equal(normalizeEndpoint('https://api.deepseek.com'), 'https://api.deepseek.com/chat/completions');
assert.equal(normalizeEndpoint('https://api.deepseek.com/v1'), 'https://api.deepseek.com/v1/chat/completions');

const msgs = [{ role: 'user', content: 'hi' }];
const { endpoint, body } = buildChatBody({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiKey: 'sk-x' }, msgs, { maxTokens: 12 });
assert.equal(endpoint, 'https://api.deepseek.com/chat/completions');
assert.equal(body.thinking.type, 'disabled');
assert.equal(body.max_tokens, 12);

const other = buildChatBody({ baseUrl: 'https://example.com/v1', model: 'other-model', apiKey: 'sk-x' }, msgs);
assert.equal(other.body.thinking, undefined);
assert.equal(other.endpoint, 'https://example.com/v1/chat/completions');

console.log('deepseek.test.mjs ✓ 断言通过');
