import type { PayloadOf, RequestTag } from "@kiko/protocol";

export type Payload<Tag extends RequestTag> = PayloadOf<Tag>;
