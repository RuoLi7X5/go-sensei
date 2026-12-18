// 智子引擎参数（allowlist 构建，杜绝任意字符串注入）
export const ZHIzi_BASE = 'https://www.zhizigo.com';

export const GPU_TYPES = new Set(['1x', '3x', '6x', '12x', '24x', 'vip-share']);
export const KATA_NAMES = new Set(['katago-TENSORRT', 'katago-CUDA']);
export const KATA_WEIGHTS = new Set(['18bnbt', 'fdx', '28bnbt']);

export function buildArgs({ gpuType = '1x', kataName = 'katago-TENSORRT', kataWeight = '28bnbt' } = {}) {
  if (!GPU_TYPES.has(gpuType)) throw new Error(`不支持的 GPU 类型: ${gpuType}`);
  if (!KATA_NAMES.has(kataName)) throw new Error(`不支持的引擎: ${kataName}`);
  if (!KATA_WEIGHTS.has(kataWeight)) throw new Error(`不支持的权重: ${kataWeight}`);
  return ['--platform', 'all', '--engine-type', 'go', '--gpu-type', gpuType, '--kata-name', kataName, '--kata-weight', kataWeight].join(' ');
}
