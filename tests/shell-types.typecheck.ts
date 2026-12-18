// Compile-time checks for types/shell-types.d.ts: tsc fails when a call
// no longer resolves to the narrowed signature. This file is never run.
import type Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

type IsAny<T> = 0 extends 1 & T ? true : false;
type IsGrab<T> = IsAny<T> extends true ? false : [T] extends [Clutter.Grab] ? true : false;

declare const actor: Clutter.Actor;

export function pushModalReturnsGrab(): IsGrab<ReturnType<typeof callPushModal>> {
    return true;
}

export function callPushModal() {
    return Main.pushModal(actor);
}
