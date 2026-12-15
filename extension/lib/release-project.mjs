// 构建、封包和宿主验签共用同一个签名字段，两个宿主的凭证不能互换。
export function releaseProject(workflows) {
  return workflows ? 'webkernel-workflows' : 'webkernel';
}
