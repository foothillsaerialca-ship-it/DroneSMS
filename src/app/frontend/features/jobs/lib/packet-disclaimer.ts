/**
 * File purpose: Holds the legal notice printed on the cover of every generated job packet.
 * Fallback/error behavior: Static text; no runtime failure path.
 * Known limitation: The wording is the product's specified disclaimer (docs/DroneSMS Lovable Prompt v2.pdf) and must change only with legal review.
 */
export const PACKET_DISCLAIMER_HEADING = 'Important Notice';

export const PACKET_DISCLAIMER =
  'This compliance packet was generated using DroneSMS and is intended to support documentation of safety management practices. DroneSMS is not a regulatory authority. This document does not guarantee legal or regulatory compliance with FAA, OSHA, EPA, or any other governing body. Operators are responsible for verifying that their operations meet all applicable federal, state, and local requirements.';
