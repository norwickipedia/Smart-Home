import type { ActionType, LaunchRequest } from "./types.js";

/**
 * How to open a title in a service's TV app.
 *
 * Samsung Tizen apps accept an optional "metaTag" on launch, but only some apps use it, and each
 * needs the service's OWN content id (not TMDB's). We know the formats for Netflix and YouTube.
 * For everything else we open the app and the phone offers "Type the title on the TV".
 */
export interface DeepLinkPlan {
  launch: LaunchRequest;
  mode: "deeplink" | "app";
}

/** Extract a service-specific content id from a web URL (as returned by Watchmode). */
export function contentIdFromUrl(serviceId: string, url: string): string | null {
  const patterns: Record<string, RegExp> = {
    netflix: /netflix\.com\/(?:[a-z-]+\/)?(?:title|watch)\/(\d+)/i,
    youtube: /(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{6,})/i,
    prime: /(?:amazon\.com\/(?:gp\/video\/detail|dp)\/|primevideo\.com\/detail\/(?:[^/]+\/)?)([A-Z0-9]{10,})/i,
    disney: /disneyplus\.com\/(?:[a-z-]+\/)?(?:video|movies|series|browse\/entity-)[^/]*\/?(?:[^/]+\/)?([\w-]{8,})/i,
    hulu: /hulu\.com\/(?:series|movie|watch)\/(?:[\w-]*-)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
  };
  const m = patterns[serviceId]?.exec(url);
  return m?.[1] ?? null;
}

export function planLaunch(serviceId: string, appId: string, contentId?: string | null, defaultAction: ActionType = "DEEP_LINK"): DeepLinkPlan {
  if (contentId) {
    switch (serviceId) {
      case "netflix":
        return { mode: "deeplink", launch: { appId, actionType: "DEEP_LINK", metaTag: `m=${contentId}&source_type_payload=groupIndex%3D2%26tileIndex%3D0%26action%3Dmdp%26movieId%3D${contentId}` } };
      case "youtube":
        return { mode: "deeplink", launch: { appId, actionType: "DEEP_LINK", metaTag: `v=${contentId}` } };
    }
  }
  return { mode: "app", launch: { appId, actionType: defaultAction } };
}
