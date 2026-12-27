// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import L from "leaflet";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MapPicker } from "../../src/settings/MapPicker.js";
import type { MapTileConfigDto } from "../../src/api/types.js";

// jsdom doesn't implement ResizeObserver - MapPicker uses it to fix Leaflet's size once its
// tab panel becomes visible (see MapPicker.tsx's comment on this). Not exercised by these tests.
class MockResizeObserver {
  static instances: MockResizeObserver[] = [];
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
  private readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    MockResizeObserver.instances.push(this);
  }

  trigger() {
    this.callback([], this as unknown as ResizeObserver);
  }
}
vi.stubGlobal("ResizeObserver", MockResizeObserver);

const TILE_CONFIG: MapTileConfigDto = {
  enabled: true,
  tile_url: "https://tile.example/{z}/{x}/{y}.png",
  attribution: "© OpenStreetMap contributors",
  max_zoom: 19,
  contact_configured: true,
};

/** jsdom defaults every element's getBoundingClientRect to all-zero, which breaks Leaflet's
 * pixel<->latlng projection - give the map container real dimensions so a simulated click
 * resolves to a real (non-NaN) point. */
function giveContainerSize(container: HTMLElement): void {
  const mapDiv = container.querySelector(".location-map-picker") as HTMLElement;
  mapDiv.getBoundingClientRect = () =>
    ({ width: 400, height: 300, top: 0, left: 0, right: 400, bottom: 300, x: 0, y: 0, toJSON() {} }) as DOMRect;
}

afterEach(cleanup);

describe("MapPicker", () => {
  it("renders an empty world view when no coordinates are set", () => {
    const { container } = render(
      <MapPicker latitude={null} longitude={null} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );
    expect(container.querySelector(".location-map-picker")).toBeTruthy();
    expect(container.querySelector(".leaflet-marker-icon")).toBeFalsy();
  });

  it("renders a marker when coordinates are set", () => {
    const { container } = render(
      <MapPicker latitude={51.5074} longitude={-0.1278} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );
    expect(container.querySelector(".leaflet-marker-icon")).toBeTruthy();
  });

  it("calls onPick with a lat/lng pair when the map is double-clicked", () => {
    const onPick = vi.fn();
    const { container } = render(
      <MapPicker latitude={null} longitude={null} zoom={15} tileConfig={TILE_CONFIG} onPick={onPick} />,
    );
    giveContainerSize(container);
    const mapDiv = container.querySelector(".location-map-picker") as HTMLElement;
    mapDiv.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 200, clientY: 150 }));

    expect(onPick).toHaveBeenCalledTimes(1);
    const [lat, lng] = onPick.mock.calls[0] as [number, number];
    expect(Number.isFinite(lat)).toBe(true);
    expect(Number.isFinite(lng)).toBe(true);
  });

  it("does not call onPick on a single click so pan/explore keeps the pin", () => {
    const onPick = vi.fn();
    const { container } = render(
      <MapPicker latitude={40.7128} longitude={-74.006} zoom={15} tileConfig={TILE_CONFIG} onPick={onPick} />,
    );
    giveContainerSize(container);
    const mapDiv = container.querySelector(".location-map-picker") as HTMLElement;
    mapDiv.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 200, clientY: 150 }));

    expect(onPick).not.toHaveBeenCalled();
  });

  it("does not call onPick when double-clicked while disabled", () => {
    const onPick = vi.fn();
    const { container } = render(
      <MapPicker latitude={null} longitude={null} zoom={15} tileConfig={TILE_CONFIG} disabled onPick={onPick} />,
    );
    giveContainerSize(container);
    const mapDiv = container.querySelector(".location-map-picker") as HTMLElement;
    mapDiv.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 200, clientY: 150 }));

    expect(onPick).not.toHaveBeenCalled();
  });

  it("applies the disabled modifier class when disabled", () => {
    const { container } = render(
      <MapPicker latitude={null} longitude={null} zoom={15} tileConfig={TILE_CONFIG} disabled onPick={() => {}} />,
    );
    expect(container.querySelector(".location-map-picker--disabled")).toBeTruthy();
  });

  it("re-renders the marker when coordinates change from null to a value", () => {
    const { container, rerender } = render(
      <MapPicker latitude={null} longitude={null} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );
    expect(container.querySelector(".leaflet-marker-icon")).toBeFalsy();

    rerender(
      <MapPicker latitude={40.7128} longitude={-74.006} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );
    expect(container.querySelector(".leaflet-marker-icon")).toBeTruthy();
  });

  it("removes the marker when coordinates change back to null (Clear map location)", () => {
    const { container, rerender } = render(
      <MapPicker latitude={40.7128} longitude={-74.006} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );
    expect(container.querySelector(".leaflet-marker-icon")).toBeTruthy();

    rerender(<MapPicker latitude={null} longitude={null} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />);
    expect(container.querySelector(".leaflet-marker-icon")).toBeFalsy();
  });

  it("moves the existing marker and pans when coordinates change", () => {
    const setLatLng = vi.spyOn(L.Marker.prototype, "setLatLng");
    const panTo = vi.spyOn(L.Map.prototype, "panTo");
    const { rerender } = render(
      <MapPicker latitude={40.7128} longitude={-74.006} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );

    rerender(
      <MapPicker latitude={51.5074} longitude={-0.1278} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );

    expect(setLatLng).toHaveBeenCalledWith([51.5074, -0.1278]);
    expect(panTo).toHaveBeenCalledWith([51.5074, -0.1278]);
    setLatLng.mockRestore();
    panTo.mockRestore();
  });

  it("setViews when coordinates and zoom both change on an existing pin", () => {
    const setView = vi.spyOn(L.Map.prototype, "setView");
    const panTo = vi.spyOn(L.Map.prototype, "panTo");
    const { rerender } = render(
      <MapPicker latitude={40.7128} longitude={-74.006} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );
    setView.mockClear();
    panTo.mockClear();

    rerender(
      <MapPicker latitude={51.5074} longitude={-0.1278} zoom={12} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );

    expect(setView).toHaveBeenCalledWith([51.5074, -0.1278], 12);
    expect(panTo).not.toHaveBeenCalled();
    setView.mockRestore();
    panTo.mockRestore();
  });

  it("keeps the admin's zoom when the pin was just placed on this map", () => {
    const setView = vi.spyOn(L.Map.prototype, "setView");
    const panTo = vi.spyOn(L.Map.prototype, "panTo");
    const originalMap = L.map;
    let map: L.Map | undefined;
    const mapSpy = vi.spyOn(L, "map").mockImplementation((...args) => {
      map = originalMap(...args);
      return map;
    });
    const { rerender } = render(
      <MapPicker latitude={40.7128} longitude={-74.006} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );
    map!.setZoom(18, { animate: false });
    setView.mockClear();
    panTo.mockClear();

    // Double-click on the map, then the parent commits the new coords with the default zoom.
    map!.fire("dblclick", { latlng: L.latLng(40.72, -74.0) });
    rerender(
      <MapPicker latitude={40.72} longitude={-74.0} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );

    // panTo() calls setView() internally with the current zoom; what must not happen is a
    // setView back to the saved (default) zoom.
    expect(setView).not.toHaveBeenCalledWith(expect.anything(), 15);
    expect(panTo).toHaveBeenCalledWith([40.72, -74.0]);
    expect(map!.getZoom()).toBe(18);
    mapSpy.mockRestore();
    setView.mockRestore();
    panTo.mockRestore();
  });

  describe("first pin on an event without coordinates", () => {
    function renderEmptyThenPick(viewZoom: number) {
      const setView = vi.spyOn(L.Map.prototype, "setView");
      const originalMap = L.map;
      let map: L.Map | undefined;
      const mapSpy = vi.spyOn(L, "map").mockImplementation((...args) => {
        map = originalMap(...args);
        return map;
      });
      const props = { zoom: 15, tileConfig: TILE_CONFIG, onPick: () => {} };
      const view = render(<MapPicker latitude={null} longitude={null} {...props} />);
      map!.setZoom(viewZoom, { animate: false });
      map!.fire("dblclick", { latlng: L.latLng(40.72, -74.0) });
      setView.mockClear();
      view.rerender(<MapPicker latitude={40.72} longitude={-74.0} {...props} />);
      return {
        map: map!,
        setView,
        props,
        view,
        restore: () => {
          mapSpy.mockRestore();
          setView.mockRestore();
        },
      };
    }

    it("keeps a zoom the admin already zoomed into", () => {
      const { map, setView, restore } = renderEmptyThenPick(18);
      expect(setView).toHaveBeenCalledWith([40.72, -74.0], 18);
      expect(map.getZoom()).toBe(18);
      restore();
    });

    it("leaves the world-level fallback view for the saved zoom", () => {
      const { setView, restore } = renderEmptyThenPick(2);
      expect(setView).toHaveBeenCalledWith([40.72, -74.0], 15);
      restore();
    });

    it("does not leak the pick into a later search result", () => {
      const { map, setView, props, view, restore } = renderEmptyThenPick(18);
      setView.mockClear();
      view.rerender(<MapPicker latitude={51.5074} longitude={-0.1278} {...props} />);
      expect(setView).toHaveBeenCalledWith([51.5074, -0.1278], 15);
      expect(map.getZoom()).toBe(15);
      restore();
    });
  });

  it("does not pan back to the pin when only zoom changes", () => {
    const panTo = vi.spyOn(L.Map.prototype, "panTo");
    const setView = vi.spyOn(L.Map.prototype, "setView");
    const { rerender } = render(
      <MapPicker latitude={40.7128} longitude={-74.006} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );
    panTo.mockClear();
    setView.mockClear();

    rerender(
      <MapPicker latitude={40.7128} longitude={-74.006} zoom={12} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );

    expect(panTo).not.toHaveBeenCalled();
    expect(setView).not.toHaveBeenCalled();
    panTo.mockRestore();
    setView.mockRestore();
  });

  it("reports the marker position when dragging ends", () => {
    const onPick = vi.fn();
    const originalMarker = L.marker;
    let marker: L.Marker | undefined;
    const markerSpy = vi.spyOn(L, "marker").mockImplementation((...args) => {
      marker = originalMarker(...args);
      return marker;
    });
    render(
      <MapPicker latitude={40.7128} longitude={-74.006} zoom={15} tileConfig={TILE_CONFIG} onPick={onPick} />,
    );

    marker!.setLatLng([41, -73]);
    marker!.fire("dragend");

    expect(onPick).toHaveBeenCalledWith(41, -73);
    markerSpy.mockRestore();
  });

  it("enables and disables dragging when disabled changes", () => {
    const originalMarker = L.marker;
    let marker: L.Marker | undefined;
    const markerSpy = vi.spyOn(L, "marker").mockImplementation((...args) => {
      marker = originalMarker(...args);
      return marker;
    });
    const { rerender } = render(
      <MapPicker latitude={40.7128} longitude={-74.006} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );
    const disable = vi.spyOn(marker!.dragging, "disable");
    const enable = vi.spyOn(marker!.dragging, "enable");

    rerender(
      <MapPicker latitude={40.7128} longitude={-74.006} zoom={15} tileConfig={TILE_CONFIG} disabled onPick={() => {}} />,
    );
    rerender(
      <MapPicker latitude={40.7128} longitude={-74.006} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );

    expect(disable).toHaveBeenCalled();
    expect(enable).toHaveBeenCalled();
    disable.mockRestore();
    enable.mockRestore();
    markerSpy.mockRestore();
  });

  it("invalidates the map size when its container is resized", () => {
    const invalidateSize = vi.spyOn(L.Map.prototype, "invalidateSize");
    render(<MapPicker latitude={null} longitude={null} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />);

    MockResizeObserver.instances.at(-1)!.trigger();

    expect(invalidateSize).toHaveBeenCalledTimes(1);
    invalidateSize.mockRestore();
  });

  it("sets a referrerPolicy on the tile layer so OpenStreetMap sees an identifying Referer", () => {
    const tileLayerSpy = vi.spyOn(L, "tileLayer");
    render(
      <MapPicker latitude={null} longitude={null} zoom={15} tileConfig={TILE_CONFIG} onPick={() => {}} />,
    );

    expect(tileLayerSpy).toHaveBeenCalledWith(
      TILE_CONFIG.tile_url,
      expect.objectContaining({ referrerPolicy: "strict-origin-when-cross-origin" }),
    );
    tileLayerSpy.mockRestore();
  });

  it("does not report view-only zoom or pan (only picks reach the parent)", () => {
    const onPick = vi.fn();
    const originalMap = L.map;
    let map: L.Map | undefined;
    const mapSpy = vi.spyOn(L, "map").mockImplementation((...args) => {
      map = originalMap(...args);
      return map;
    });

    render(
      <MapPicker latitude={51.5074} longitude={-0.1278} zoom={15} tileConfig={TILE_CONFIG} onPick={onPick} />,
    );

    map!.setZoom(12);
    map!.panTo([48.85, 2.35], { animate: false });
    expect(onPick).not.toHaveBeenCalled();
    mapSpy.mockRestore();
  });
});
