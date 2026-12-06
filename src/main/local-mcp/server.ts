import { createServer,type Server as HTTPServer,type IncomingMessage,type ServerResponse } from 'node:http'
import { randomBytes,randomUUID,timingSafeEqual } from 'node:crypto'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema,ListToolsRequestSchema,ListResourcesRequestSchema,ReadResourceRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { LocalMCPClientTokenSchema,LocalMCPStartSchema,localMCPGrantAllows,type LocalMCPStart,type LocalMCPState,type LocalMCPGrant,type LocalMCPTool } from '../../shared/local-mcp'
import { veniceHttpPrefix } from '../../shared/venice-http'
import { proxyVeniceHTTP, type OpenVeniceRequest, type VeniceHttpApproval } from './venice-http'
import { chatboxHelpTool, localMCPInstructions, readLocalMCPHelp } from './help'

export interface LocalMCPBackend {
  listTools(grant:LocalMCPGrant,signal:AbortSignal):Promise<LocalMCPTool[]>
  callTool(grant:LocalMCPGrant,name:string,args:Record<string,unknown>,callId:string,signal:AbortSignal):Promise<unknown>
  listResources(grant:LocalMCPGrant,signal:AbortSignal):Promise<any[]>
  readResource(grant:LocalMCPGrant,uri:string,signal:AbortSignal):Promise<any>
  authorizeVeniceHTTP?(grant: LocalMCPGrant, metadata: VeniceHttpApproval, signal: AbortSignal): Promise<string>
}
function deny(response:ServerResponse,status:number,message:string){if(!response.headersSent)response.writeHead(status,{'content-type':'application/json','cache-control':'no-store'}).end(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32000,message}}))}
/** Each listener has a fresh internal grant even when its client credential is remembered. */
export class LocalMCPServer {
  private http:HTTPServer|undefined
  private grant:LocalMCPGrant|undefined
  private accessToken: string | undefined
  private pending=new Map<string,AbortController>()
  private veniceRequests = new Set<AbortController>()
  constructor(private readonly backend:LocalMCPBackend, private readonly openVeniceRequest?: OpenVeniceRequest){}
  state():LocalMCPState{return this.grant?structuredClone({...this.grant, ...(this.accessToken !== undefined ? {accessToken:this.accessToken} : {})}):{running:false}}
  async start(input:LocalMCPStart, accessToken?: string){
    const parsed=LocalMCPStartSchema.parse(input)
    if (accessToken !== undefined) LocalMCPClientTokenSchema.parse(accessToken)
    if(parsed.application&&!parsed.endpointId)throw new Error('Application endpoints need an identity')
    if(parsed.application?.mode==='router'&&(parsed.permissions.execute||parsed.permissions.search||parsed.permissions.forwardMCP||parsed.permissions.multiAgent))throw new Error('Router endpoints cannot grant workspace execution, agents, search or other MCP services')
    if(parsed.permissions.execute&&(!parsed.permissions.readFiles||!parsed.permissions.writeFiles))throw new Error('Code execution requires read and write access')
    if(parsed.permissions.automaticModels&&!parsed.permissions.models)throw new Error('Automatic model calls require model access')
    await this.stop()
    const token=randomBytes(32).toString('base64url'),startedAt=Date.now()
    const http=createServer((request,response)=>{void this.handle(request,response).catch(()=>deny(response,500,'Local MCP request failed'))})
    http.maxConnections=16;http.headersTimeout=10000;http.requestTimeout=90000;http.keepAliveTimeout=5000
    this.http=http
    try{await new Promise<void>((resolve,reject)=>{http.once('error',reject);http.listen(parsed.port,'127.0.0.1',()=>{http.off('error',reject);resolve()})})}
    catch(error){this.http=undefined;http.close();throw error}
    const address=http.address();if(!address||typeof address==='string')throw new Error('Local MCP address unavailable')
    this.grant={running:true,sessionId:parsed.sessionId,...(parsed.endpointId?{endpointId:parsed.endpointId}:{}),...(parsed.application?{application:parsed.application}:{}),keepWhileLocked:parsed.keepWhileLocked,allowOperationsWhileLocked:parsed.allowOperationsWhileLocked,permissions:parsed.permissions,token,url:'http://127.0.0.1:'+address.port+'/mcp',startedAt}
    this.accessToken = accessToken
    return this.state()
  }
  async stop(){
    this.cancelVeniceRequests()
    this.grant=undefined;this.accessToken=undefined;for(const pending of this.pending.values())pending.abort();this.pending.clear()
    const http=this.http;this.http=undefined
    if(http){http.closeAllConnections();await new Promise<void>(resolve=>http.close(()=>resolve()))}
  }
  cancelVeniceRequests() {
    for (const controller of this.veniceRequests) controller.abort()
  }
  private async handleVeniceHTTP(request: IncomingMessage, response: ServerResponse, grant: LocalMCPGrant) {
    const authorize = this.backend.authorizeVeniceHTTP
    if (request.headers['sec-fetch-site'] !== undefined || !authorize || !localMCPGrantAllows(grant, 'venice_raw')) {
      request.resume(); deny(response, 403, 'Direct Venice API access is not allowed for this endpoint'); return
    }
    if (this.veniceRequests.size >= 2) {
      request.resume(); deny(response, 429, 'Too many simultaneous Venice transfers'); return
    }
    const controller = new AbortController()
    this.veniceRequests.add(controller)
    const timer = setTimeout(() => controller.abort(), 5 * 60 * 1000)
    const abort = () => controller.abort()
    response.once('close', abort)
    request.once('aborted', abort)
    try {
      await proxyVeniceHTTP(request, response, controller.signal, metadata => authorize(grant, metadata, controller.signal), this.openVeniceRequest)
    } finally {
      clearTimeout(timer)
      request.removeListener('aborted', abort)
      response.removeListener('close', abort)
      this.veniceRequests.delete(controller)
    }
  }
  private async handle(request:IncomingMessage,response:ServerResponse){
    const grant=this.grant
    response.setHeader('cache-control','no-store');response.setHeader('x-content-type-options','nosniff')
    if(!grant){deny(response,503,'Local MCP server is stopped');return}
    const expectedHost=new URL(grant.url).host
    if(request.headers.host!==expectedHost||request.headers.origin!==undefined||!['127.0.0.1','::ffff:127.0.0.1'].includes(request.socket.remoteAddress||'')){request.resume();deny(response,403,'Only authorized local clients without a browser origin are accepted');return}
    if (this.accessToken === '') {
      if (request.headers['sec-fetch-site'] !== undefined) {
        request.resume();deny(response,403,'Browser requests are not accepted');return
      }
    } else {
      const authorization = new TextEncoder().encode(request.headers.authorization || '')
      const expected = new TextEncoder().encode('Bearer ' + (this.accessToken ?? grant.token))
      if (authorization.length !== expected.length || !timingSafeEqual(authorization, expected)) {
        request.resume();deny(response,401,'A valid local MCP bearer token is required');return
      }
    }
    if(request.url?.startsWith(veniceHttpPrefix + '/')) { await this.handleVeniceHTTP(request, response, grant); return }
    if(request.url!=='/mcp'){request.resume();deny(response,404,'Unknown MCP endpoint');return}
    if(request.method!=='POST'){request.resume();deny(response,405,'Use MCP Streamable HTTP POST requests');return}
    if(Number(request.headers['content-length'])>512*1024){request.resume();deny(response,413,'MCP request exceeds the size limit');return}
    const chunks:Uint8Array<ArrayBuffer>[]=[];let length=0
    for await(const chunk of request){length+=chunk.length;if(length>512*1024){deny(response,413,'MCP request exceeds the size limit');return}chunks.push(Uint8Array.from(chunk))}
    const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
    let body:any;try{body=JSON.parse(new TextDecoder().decode(bytes))}catch{deny(response,400,'Invalid MCP JSON');return}
    if(!body||Array.isArray(body)||typeof body!=='object'){deny(response,400,'Only single MCP messages are accepted');return}
    if(body.method==='notifications/cancelled'){
      this.pending.get(String(body.params?.requestId))?.abort();response.writeHead(202).end();return
    }
    if(this.pending.size>=8){deny(response,429,'Too many local MCP requests');return}
    const requestId=body.id===undefined?randomUUID():String(body.id)
    if(this.pending.has(requestId)){deny(response,409,'This MCP request is already running');return}
    const controller=new AbortController();this.pending.set(requestId,controller)
    const timer=setTimeout(()=>controller.abort(),5*60*1000)
    const server=new Server({name:'chatbox-venice-local',version:'1.0.0'},
      {capabilities:{tools:{},resources:{}},instructions:localMCPInstructions})
    const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})
    const alive=()=>{controller.signal.throwIfAborted();if(this.grant!==grant)throw new Error('Local MCP access was revoked')}
    const listTools=async()=>{
      alive()
      const tools=await this.backend.listTools(grant,controller.signal)
      alive()
      return tools.filter(tool=>tool.name!==chatboxHelpTool.name)
    }
    server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:[...await listTools(),chatboxHelpTool]}))
    server.setRequestHandler(CallToolRequestSchema,async message=>{
      alive();const args=message.params.arguments??{},name=message.params.name
      if(name!==chatboxHelpTool.name&&!localMCPGrantAllows(grant,name,args))return {isError:true,content:[{type:'text',text:'This tool or action is outside the shared chat permissions'}]}
      try {
        const output = name===chatboxHelpTool.name
          ? readLocalMCPHelp(grant,args,await listTools())
          : await this.backend.callTool(grant, name, args, 'local-mcp:' + grant.startedAt + ':' + requestId, controller.signal)
        alive()
        const text = JSON.stringify(output ?? null)
        if (Buffer.byteLength(text) > 16 * 1024 * 1024) throw new Error('MCP output exceeds the size limit')
        if (name === 'venice_voice_library' && args.action === 'preview' && output && typeof output === 'object' &&
          'data' in output && typeof output.data === 'string' && 'mimeType' in output &&
          (output.mimeType === 'audio/mpeg' || output.mimeType === 'audio/wav')) {
          const { data, mimeType, ...metadata } = output
          return { content: [{ type: 'text', text: JSON.stringify({ ...metadata, mimeType }) }, { type: 'audio', data, mimeType }] }
        }
        const blocked = !!output && typeof output === 'object' && 'blocked' in output && output.blocked === true
        return { ...(blocked ? { isError: true } : {}), content: [{ type: 'text', text }] }
      }
      catch(error){return {isError:true,content:[{type:'text',text:String((error as Error)?.message||error).slice(0,2000)}]}}
    })
    server.setRequestHandler(ListResourcesRequestSchema,async()=>{alive();return {resources:grant.permissions.readFiles?await this.backend.listResources(grant,controller.signal):[]}})
    server.setRequestHandler(ReadResourceRequestSchema,async message=>{alive();if(!grant.permissions.readFiles)throw new Error('File reading is not allowed');return this.backend.readResource(grant,message.params.uri,controller.signal)})
    const cleanup=()=>{controller.abort();clearTimeout(timer);if(this.pending.get(requestId)===controller)this.pending.delete(requestId);void transport.close().catch(()=>{});void server.close().catch(()=>{})}
    response.once('close',cleanup)
    try{await server.connect(transport);await transport.handleRequest(request,response,body)}catch{cleanup();deny(response,500,'Local MCP transport failed')}
  }
}
