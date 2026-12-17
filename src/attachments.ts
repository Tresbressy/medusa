export type Attachment = { id: string; name: string; preview: string }
export type RunAttachment = Pick<Attachment, 'id' | 'name'> | { name: string; text: string }

export const attachmentCount = 5
