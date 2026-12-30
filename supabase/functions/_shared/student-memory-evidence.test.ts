import { dropUnsupportedAdds } from "./student-memory.ts";

const add = [{ section: "strengths", text: "a" }, { section: "pace", text: "b" }];
const user = (content: string) => ({ role: "user", content });

Deno.test("button presses and questions add no knowledge claims", () => {
  const patch = dropUnsupportedAdds({ add }, [user("Ready for Privilege Rings"), user("[LESSON_CONTINUE]"), user("So how does this work in a bank"), user("What’s the kernel?")]);
  if (patch.add.length !== 1 || patch.add[0].section !== "pace") throw new Error(JSON.stringify(patch));
});

Deno.test("an explanation from the student keeps them", () => {
  if (dropUnsupportedAdds({ add }, [user("I think the kernel checks each request before acting")]).add.length !== 2) throw new Error("dropped");
});
