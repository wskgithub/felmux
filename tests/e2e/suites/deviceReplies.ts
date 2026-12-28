export function singleDeviceReplies(reports: string, inputs: number) {
  // tmux 3.4 比 3.2a 多报告能力 4。只允许 DA1 末尾扩展数字列表，
  // 仍须各有一条定位、状态和设备响应，且只有结束字符 z 经渲染层输入。
  return inputs === 1 && /^\x1b\[1;1R\x1b\[0n\x1b\[\?1;2(?:;\d+)*cz$/.test(reports)
}
