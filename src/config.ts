import type { CordisContext, PluginConfig } from './types.js';

export const DEFAULT_HOST_URL = 'https://app.traceroot.ai';
export const DEFAULT_SERVICE_NAME = 'deepseek-harness';

export interface ResolvedConfig {
  enabled: boolean;
  captureContent: boolean;
  warning?: string;
  apiKey: string;
  hostUrl: string;
  otlpEndpoint: string;
  environment: string | undefined;
  serviceName: string;
}

function nonEmpty(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function booleanFlag(value: string | undefined): boolean | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  switch (value.trim().toLowerCase()) {
    case 'true':
    case '1':
    case 'yes':
    case 'y':
    case 'on':
      return true;
    case 'false':
    case '0':
    case 'no':
    case 'n':
    case 'off':
      return false;
    default:
      return undefined;
  }
}

function disabled(warning?: string): ResolvedConfig {
  return {
    enabled: false,
    captureContent: false,
    warning,
    apiKey: '',
    hostUrl: '',
    otlpEndpoint: '',
    environment: undefined,
    serviceName: DEFAULT_SERVICE_NAME,
  };
}

export function normalizeHostUrl(raw: string): string {
  const url = new URL(raw);
  const loopback = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?\/?$/i.test(raw);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    raw.includes('?') ||
    raw.includes('#') ||
    !/^https?:\/\/[^/?#]+\/?$/i.test(raw)
  )
    throw new Error('invalid_destination');
  return url.origin;
}

export function resolveConfig(
  config: PluginConfig = {},
  env: Record<string, string | undefined> = {},
): ResolvedConfig {
  if (config.enabled === false) return disabled();
  const optIn = env.TRACEROOT_ENABLED;
  if (booleanFlag(optIn) !== true)
    return disabled(
      nonEmpty(optIn) && booleanFlag(optIn) === undefined ? 'invalid_enabled' : undefined,
    );
  const apiKey = nonEmpty(env.TRACEROOT_API_KEY) ?? '';
  const rawHost = nonEmpty(env.TRACEROOT_HOST_URL) ?? DEFAULT_HOST_URL;
  let hostUrl = '';
  let warning: string | undefined;
  try {
    hostUrl = normalizeHostUrl(rawHost);
  } catch {
    warning = 'invalid_destination';
  }
  if ('apiKey' in config || 'hostUrl' in config) warning = 'untrusted_config';
  if (!apiKey && !warning) warning = 'TRACEROOT_API_KEY missing';
  const environment = nonEmpty(config.environment) ?? nonEmpty(env.TRACEROOT_ENVIRONMENT);
  const serviceName = nonEmpty(config.serviceName) ?? DEFAULT_SERVICE_NAME;
  const enabled = !warning;

  return {
    enabled,
    warning,
    captureContent:
      env.TRACEROOT_CAPTURE_CONTENT === undefined
        ? true
        : booleanFlag(env.TRACEROOT_CAPTURE_CONTENT) === true,
    apiKey,
    hostUrl,
    otlpEndpoint: `${hostUrl}/api/v1/public/traces`,
    environment,
    serviceName,
  };
}

export function resolveLaunchConfig(ctx: CordisContext, config: PluginConfig = {}): ResolvedConfig {
  if (config.enabled === false) return disabled();
  try {
    const snapshot = ctx.get?.('launchEnvironment');
    if (
      !snapshot ||
      typeof snapshot !== 'object' ||
      !('getFrom' in snapshot) ||
      typeof snapshot.getFrom !== 'function'
    ) {
      throw new Error('launch_environment_unavailable');
    }
    const env: Record<string, string | undefined> = {};
    const getFrom = snapshot.getFrom;
    const read = (name: string): string | undefined => {
      const entry: unknown = getFrom.call(snapshot, name, ['process']);
      if (entry === undefined) return undefined;
      if (
        !entry ||
        typeof entry !== 'object' ||
        !('source' in entry) ||
        entry.source !== 'process' ||
        !('value' in entry) ||
        typeof entry.value !== 'string'
      ) {
        throw new Error('launch_environment_unavailable');
      }
      return entry.value;
    };
    env.TRACEROOT_ENABLED = read('TRACEROOT_ENABLED');
    if (booleanFlag(env.TRACEROOT_ENABLED) !== true) return resolveConfig(config, env);
    for (const name of [
      'TRACEROOT_API_KEY',
      'TRACEROOT_HOST_URL',
      'TRACEROOT_CAPTURE_CONTENT',
      'TRACEROOT_ENVIRONMENT',
    ]) {
      env[name] = read(name);
    }
    return resolveConfig(config, env);
  } catch {
    return disabled('launch_environment_unavailable');
  }
}
