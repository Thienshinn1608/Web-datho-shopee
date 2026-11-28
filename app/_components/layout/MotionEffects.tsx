'use client';

/**
 * Keep the shared entry point inert: a root effect can run before sibling
 * streaming boundaries hydrate. Motion belongs in the owning component's
 * rendered markup, rather than document-wide class and style decoration.
 */
export default function MotionEffects() {
  return null;
}
