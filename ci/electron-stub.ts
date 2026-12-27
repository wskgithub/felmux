// 无图形单元测试不加载 Electron 二进制。需要应用目录的测试应走隔离的 E2E。
export const shell = {
  trashItem(): never {
    throw Error('The desktop trash is unavailable in unit tests')
  }
}
export const app = {
  getPath(): never {
    throw Error('Electron paths are unavailable in unit tests')
  }
}
