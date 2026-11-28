import * as path from 'node:path';

// Windows 下盘符大小写与分隔符写法不同仍指向同一路径，Uri.fsPath 又可能把盘符转成小写，统一交给 path.relative 归一。
export function isSamePath(left: string, right: string): boolean {
  return path.relative(left, right) === '';
}