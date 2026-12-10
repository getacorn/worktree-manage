import { mountTree } from 'acorn-plugin-sdk'
import { solidTree } from 'acorn-plugin-sdk/remote'
import { Detail } from './Detail.tsx'
import { List } from './List.tsx'

// One entry per rail region. The manifest's source names them `list` and `detail`, and the host mounts
// each as its own tree in this one worker, which is what lets them share ./model.ts.
mountTree({
  list: solidTree(List),
  detail: solidTree(Detail),
})
