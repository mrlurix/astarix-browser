'use strict';

const { ProviderBase, LIMITS } = require('./provider-base');

// One streaming implementation shared by every adapter that speaks SSE. The
// parser never evaluates provider text and caps both buffer and total output.
async function readStream(response, options = {}) {
  const { onChunk = () => {}, signal } = options;
  const max = options.maxChars || LIMITS.MAX_OUTPUT_CHARS;
  const reader = response.body && response.body.getReader ? response.body.getReader() : null;
  if (!reader) {
    let json;
    try { json = await response.json(); } catch (_) { return { text: '', truncated: false }; }
    const text = ProviderBase.extractText(json) || '';
    if (text) onChunk(text.slice(0, max));
    return { text: text.slice(0, max), truncated: text.length > max };
  }
  const decoder = new TextDecoder();
  let buffer = '';
  let total = '';
  let done = false;
  let truncated = false;
  const push = (piece) => {
    if (!piece || truncated) return;
    if (total.length + piece.length > max) {
      const allowed = max - total.length;
      if (allowed > 0) { const part = piece.slice(0, allowed); total += part; onChunk(part); }
      truncated = true;
      return;
    }
    total += piece;
    onChunk(piece);
  };
  const consumeLine = (line) => {
    const parsed = ProviderBase.parseSseLine(line);
    if (!parsed) return;
    if (parsed.done) { done = true; return; }
    push(parsed.text);
  };
  while (!done && !truncated) {
    const { value, done: streamDone } = await reader.read();
    if (streamDone) break;
    if (signal && signal.aborted) throw new Error('Request canceled');
    buffer += decoder.decode(value, { stream: true });
    if (buffer.length > 200000) { buffer = ''; truncated = true; break; }
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      consumeLine(line);
      if (done || truncated) break;
    }
  }
  // Flush any partial multibyte character held by the decoder before the
  // final line is parsed; otherwise a split UTF-8 sequence is silently lost.
  buffer += decoder.decode();
  if (!done && !truncated && buffer.trim()) consumeLine(buffer);
  try { if (reader.cancel) await reader.cancel(); } catch (_) {}
  return { text: total, truncated };
}

async function readSingle(response, options = {}) {
  const max = options.maxChars || LIMITS.MAX_OUTPUT_CHARS;
  let json;
  try { json = await response.json(); }
  catch (_) {
    // A provider may ignore stream:false and answer with SSE. Treat a valid
    // event stream as compatible; anything else is an invalid response and
    // must not be reported as a successful answer.
    let body = '';
    try { body = await response.text(); } catch (_) {}
    if (body && /^data:/m.test(body.trim())) {
      const streamResponse = {
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(body));
            controller.close();
          },
        }),
      };
      return readStream(streamResponse, options);
    }
    throw new Error('Invalid response');
  }
  if (!ProviderBase.isCompletionPayload(json)) throw new Error('Invalid response');
  const text = ProviderBase.extractText(json) || '';
  const safe = text.slice(0, max);
  if (safe && typeof options.onChunk === 'function') options.onChunk(safe);
  return { text: safe, truncated: text.length > max };
}

module.exports = { readStream, readSingle };
