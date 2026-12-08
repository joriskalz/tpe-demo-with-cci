import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import type { Request, Response } from 'express'

import { scenarios } from './scenarios.js'

export async function serveTools(
  req: Request,
  res: Response,
  lookupCaller: (caseId: string) => Promise<string | undefined>,
) {
  const server = new McpServer({ name: 'tpe-service-desk', version: '1.0.0' })
  server.registerTool(
    'lookup_caller',
    {
      description:
        'Look up the registered customer name for the current call using its originating number or the configured browser demo number. Pass caseId from the session context.',
      inputSchema: { caseId: z.string().uuid() },
      annotations: { readOnlyHint: true },
    },
    async ({ caseId }) => {
      try {
        const name = await lookupCaller(caseId)
        console.info('Demo tool lookup_caller', name ? 'matched' : 'unknown')
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                name ? { known: true, name } : { known: false },
              ),
            },
          ],
        }
      } catch {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Customer directory unavailable.' }],
        }
      }
    },
  )
  for (const tool of scenarios) {
    const records = tool.records
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: { reference: z.string().trim().min(1).max(32) },
        annotations: { readOnlyHint: true },
      },
      async ({ reference }) => {
        const result =
          Object.hasOwn(records, reference) && records[reference][0]
        console.info('Demo tool', tool.name, result ? 'matched' : 'unknown')
        return {
          isError: !result,
          content: [
            {
              type: 'text',
              text: result || 'No demo record matches that reference.',
            },
          ],
        }
      },
    )
  }
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  res.on('close', () => {
    void server.close()
  })
  await server.connect(transport)
  await transport.handleRequest(req, res, req.body)
}
