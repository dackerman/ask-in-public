import test from "node:test";
import assert from "node:assert/strict";
import { charge, allowance, answer } from "../worker/model.ts";
import { models } from "../shared/models.ts";
import { quote, precise, history } from "../shared/thread.ts";
import { hash } from "../worker/lib.ts";
import worker from "../worker/index.ts";

test("integer quotes, minimum and rate accounting", () => {
  assert.deepEqual(quote(10), {
    service: 5,
    gatewayFee: 1,
    processing: 34,
    total: 50,
  });
  assert.equal(quote(100).total, 145);
  for (let i = 10; i <= 2500; i++) {
    const { total, processing, service, gatewayFee } = quote(i);
    assert.equal(total, processing + service + gatewayFee + i);
    assert.ok(total >= 50 && total * 0.971 - 30 >= i + 5 - 1e-9);
  }
  assert.equal(charge(1000, 200, 300), 6930);
  assert.equal(precise(1000000), "$1.00");
  assert.equal(precise(42300), "$0.0423");
  assert.throws(() => charge(0, 1, 0));
  assert.ok(allowance([], "hello", 3000) < 256);
});
test("real AI SDK routes only public messages via the pinned provider for every model", async () => {
  for (const model of models) {
    const calls: { role: string; content: string }[][] = [];
    const binding = {
      run: async (
        id: string,
        input: { messages: { role: string; content: string }[] },
        options: {
          gateway: { id: string };
          extraHeaders: Record<string, string>;
        },
      ) => {
        assert.equal(id, model.id);
        assert.equal(options.gateway.id, "trusted-ai-answers");
        assert.equal(
          options.extraHeaders["cf-aig-allowed-providers"],
          model.route,
        );
        calls.push(input.messages);
        return Response.json({
          choices: [
            {
              message: { role: "assistant", content: "Because." },
              finish_reason: "stop",
            },
          ],
          usage: {
            prompt_tokens: 1000,
            prompt_tokens_details: { cached_tokens: 200 },
            completion_tokens: 300,
            completion_tokens_details: { reasoning_tokens: 20 },
            total_tokens: 1300,
          },
        });
      },
    } as Partial<Ai>;
    const first = await answer(
      binding as Ai,
      [],
      "Why?",
      1000000,
      false,
      model,
    );
    assert.equal(first.cost, charge(1000, 200, 300, model));
    assert.equal(first.reasoning, 20);
    const second = await answer(
      binding as Ai,
      [first],
      "What else?",
      1000000 - first.cost,
      false,
      model,
    );
    assert.equal(second.answer, "Because.");
    assert.deepEqual(calls, [
      history([], "Why?"),
      history([first], "What else?"),
    ]);
  }
});
test("no call after exhaustion", async () => {
  await assert.rejects(
    answer({} as Ai, [], "Continue", 1, false),
    /Insufficient budget/,
  );
});
test("worker fails closed without live secrets", async () => {
  const result = await worker.fetch(
    new Request("https://example.org/api/login?as=guest"),
    {} as Env,
    {} as ExecutionContext,
  );
  assert.equal(result.status, 503);
});
test("PKCE challenge uses base64url", async () => {
  assert.equal((await hash("test")).length, 43);
});
for (const chunkSize of [9, 4096])
  test(`streams text and files in order in ${chunkSize}-byte chunks without exposing reasoning`, async () => {
    const frame = (delta: object) => ({ choices: [{ index: 0, delta }] });
    const packets = [
      frame({ reasoning_content: "private analysis" }),
      frame({ content: "Look " }),
      frame({ content: "here." }),
      frame({
        images: [
          {
            type: "image_url",
            image_url: { url: "data:image/png;base64,iVBORw0KGgo=" },
          },
        ],
      }),
      { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
      {
        choices: [],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      },
    ];
    const ai = {
      run: async (_id: string, input: { stream: boolean }) => {
        assert.equal(input.stream, true);
        const data =
          packets.map((x) => "data: " + JSON.stringify(x) + "\n\n").join("") +
          "data: [DONE]\n\n";
        return new Response(
          new ReadableStream({
            start(out) {
              for (let i = 0; i < data.length; i += chunkSize)
                out.enqueue(
                  new TextEncoder().encode(data.slice(i, i + chunkSize)),
                );
              out.close();
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      },
    } as Partial<Ai>;
    const pieces: string[] = [];
    const result = await answer(
      ai as Ai,
      [],
      "please",
      1000000,
      false,
      models[0],
      {
        delta: (s) => pieces.push(s),
        file: (mediaType, bytes, offset) => {
          assert.equal(mediaType, "image/png");
          assert.equal(bytes.length, 8);
          return {
            url: "/media/sample",
            mediaType,
            size: bytes.length,
            offset,
          };
        },
      },
    );
    assert.deepEqual(pieces, ["Look ", "here."]);
    assert.equal(result.answer, "Look here.");
    assert.equal(result.files?.length, 1);
    assert.equal(result.files?.[0].offset, 10);
    assert.equal(result.cost, 600);
    assert(!JSON.stringify(result).includes("private analysis"));
  });
