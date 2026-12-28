// 正则匹配只在独立 worker 内运行。耗时过长时界面可终止整个查询。
self.onmessage = ({ data }: MessageEvent<{ pattern: string; flags: string; lines: string[] }>) => {
  try {
    const re = new RegExp(data.pattern, data.flags)
    self.postMessage(data.lines.map((line) => line.search(re)))
  } catch {
    self.postMessage(null)
  }
}
