// Minimal ambient declaration for ali-oss (no bundled types in the package).
declare module 'ali-oss' {
  interface OSSOptions {
    region: string
    accessKeyId: string
    accessKeySecret: string
    bucket: string
    [key: string]: unknown
  }
  interface GetResult {
    content: Buffer
    res: unknown
  }
  interface PutResult {
    name: string
    url: string
    res: unknown
  }
  export default class OSS {
    constructor(options: OSSOptions)
    get(name: string): Promise<GetResult>
    put(name: string, file: string | Buffer | Blob): Promise<PutResult>
    delete(name: string): Promise<unknown>
    list(query: unknown): Promise<unknown>
  }
}
