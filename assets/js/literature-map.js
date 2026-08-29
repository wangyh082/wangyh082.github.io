(function () {
  "use strict";

  var root = document.getElementById("literature-map");
  if (!root) return;

  if (!window.fetch) {
    var unsupportedStatus = root.querySelector("[data-map-status]");
    if (unsupportedStatus) {
      unsupportedStatus.textContent =
        "This browser cannot load the interactive map. The complete publication list remains available below.";
    }
    root.classList.add("has-map-error");
    return;
  }

  var svg = root.querySelector("[data-map-svg]");
  var canvas = root.querySelector("[data-map-canvas]");
  var tooltip = root.querySelector("[data-map-tooltip]");
  var details = root.querySelector("[data-map-details]");
  var status = root.querySelector("[data-map-status]");
  var yearSelect = root.querySelector("[data-map-year]");
  var nodeCount = root.querySelector("[data-map-node-count]");
  var edgeCount = root.querySelector("[data-map-edge-count]");
  var verifiedOn = root.querySelector("[data-map-verified-on]");
  var sourceUrl = root.getAttribute("data-source");
  var ns = "http://www.w3.org/2000/svg";
  var width = 1040;
  var height = 620;
  var transform = { x: 0, y: 0, k: 1 };
  var selectedDoi = null;
  var graph = null;

  function createSvg(tag, attrs) {
    var element = document.createElementNS(ns, tag);
    Object.keys(attrs || {}).forEach(function (key) {
      element.setAttribute(key, attrs[key]);
    });
    return element;
  }

  function normalizeDoi(value) {
    if (!value) return "";
    return value
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
      .replace(/^doi:\s*/i, "")
      .trim()
      .toLowerCase();
  }

  function extractPapers() {
    var articles = document.querySelectorAll(
      "article.publication-card, article.publication-compact"
    );

    return Array.prototype.map.call(articles, function (article) {
      var titleLink = article.querySelector("h4 a");
      var heading = article.querySelector("h4");
      var authorLine = heading ? heading.nextElementSibling : null;
      var venueLine = article.querySelector(".publication-venue");
      var doiLink = article.querySelector(
        '.publication-links a[href*="doi.org"]'
      );

      if (!titleLink || !authorLine || !venueLine || !doiLink) return null;

      var yearMatches = venueLine.textContent.match(/\b(?:19|20)\d{2}\b/g) || [];
      var venue = venueLine.textContent.trim();
      var doi = normalizeDoi(doiLink.getAttribute("href"));
      var lowerVenue = venue.toLowerCase();
      var kind = "journal";

      if (
        /conference|proceedings|\bibm\b|\bccdc\b|\bicic\b/.test(lowerVenue)
      ) {
        kind = "conference";
      } else if (/^in\s/i.test(venue) || /book chapter/i.test(lowerVenue)) {
        kind = "chapter";
      }

      return {
        doi: doi,
        title: titleLink.textContent.trim(),
        authors: authorLine.textContent.trim(),
        venue: venue,
        year: Number(yearMatches[yearMatches.length - 1]),
        kind: kind,
        url: "https://doi.org/" + doi,
      };
    }).filter(Boolean);
  }

  function appendText(parent, tag, text, className) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = text;
    parent.appendChild(element);
    return element;
  }

  function appendExternalLink(parent, label, href) {
    var link = document.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = label;
    parent.appendChild(link);
    return link;
  }

  function resetDetails() {
    details.replaceChildren();
    appendText(details, "h4", "Select a paper");
    appendText(
      details,
      "p",
      "Choose a node to inspect its bibliographic record and every verified incoming or outgoing citation shown on the map."
    );
  }

  function evidenceItem(edge, relatedPaper, direction) {
    var item = document.createElement("li");
    var relation = appendText(item, "span", direction, "literature-map__relation");
    relation.setAttribute("aria-hidden", "true");

    var button = document.createElement("button");
    button.type = "button";
    button.textContent = relatedPaper.title;
    button.addEventListener("click", function () {
      selectPaper(relatedPaper.doi, true);
    });
    item.appendChild(button);

    var proof = document.createElement("small");
    proof.appendChild(document.createTextNode("Verified in "));
    appendExternalLink(proof, "Crossref deposit", edge.crossref_url);
    proof.appendChild(
      document.createTextNode(
        " record item " +
          edge.crossref_reference_position +
          " (key " +
          edge.crossref_reference_key +
          ") + "
      )
    );
    appendExternalLink(proof, "OpenAlex work JSON", edge.openalex_url);
    proof.appendChild(document.createTextNode(" (relation in referenced_works)"));
    item.appendChild(proof);
    return item;
  }

  function renderDetails(doi) {
    var paper = graph.paperByDoi.get(doi);
    if (!paper) return resetDetails();

    details.replaceChildren();
    appendText(details, "h4", paper.title);
    appendText(details, "p", paper.authors, "literature-map__authors");
    appendText(details, "p", paper.venue, "literature-map__venue");

    var doiRow = document.createElement("p");
    doiRow.className = "literature-map__doi";
    appendExternalLink(doiRow, "DOI: " + paper.doi, paper.url);
    details.appendChild(doiRow);

    var outgoing = graph.edges.filter(function (edge) {
      return edge.source === doi;
    });
    var incoming = graph.edges.filter(function (edge) {
      return edge.target === doi;
    });

    if (outgoing.length) {
      appendText(details, "h5", "Cites in this verified map (" + outgoing.length + ")");
      var citesList = document.createElement("ul");
      outgoing.forEach(function (edge) {
        citesList.appendChild(
          evidenceItem(edge, graph.paperByDoi.get(edge.target), "Cites")
        );
      });
      details.appendChild(citesList);
    }

    if (incoming.length) {
      appendText(details, "h5", "Cited by in this verified map (" + incoming.length + ")");
      var citedByList = document.createElement("ul");
      incoming.forEach(function (edge) {
        citedByList.appendChild(
          evidenceItem(edge, graph.paperByDoi.get(edge.source), "Cited by")
        );
      });
      details.appendChild(citedByList);
    }
  }

  function applyState() {
    if (!graph) return;
    var selectedYear = yearSelect.value;
    var related = new Set();

    if (selectedDoi) {
      related.add(selectedDoi);
      graph.edges.forEach(function (edge) {
        if (edge.source === selectedDoi) related.add(edge.target);
        if (edge.target === selectedDoi) related.add(edge.source);
      });
    }

    graph.nodeElements.forEach(function (element, doi) {
      var paper = graph.paperByDoi.get(doi);
      var yearMatch = selectedYear === "all" || String(paper.year) === selectedYear;
      var relationMatch = !selectedDoi || related.has(doi);
      element.classList.toggle("is-selected", doi === selectedDoi);
      element.classList.toggle("is-related", selectedDoi && related.has(doi));
      element.classList.toggle("is-year-match", selectedYear !== "all" && yearMatch);
      element.classList.toggle("is-dimmed", !yearMatch || !relationMatch);
      element.setAttribute("aria-pressed", doi === selectedDoi ? "true" : "false");
    });

    graph.edgeElements.forEach(function (edge, element) {
      var source = graph.paperByDoi.get(edge.source);
      var target = graph.paperByDoi.get(edge.target);
      var selectedMatch =
        !selectedDoi || edge.source === selectedDoi || edge.target === selectedDoi;
      var yearMatch =
        selectedYear === "all" ||
        String(source.year) === selectedYear ||
        String(target.year) === selectedYear;
      var hasFilter = Boolean(selectedDoi) || selectedYear !== "all";
      element.classList.toggle("is-active", hasFilter && selectedMatch && yearMatch);
      element.classList.toggle(
        "is-dimmed",
        hasFilter && (!selectedMatch || !yearMatch)
      );
    });
  }

  function selectPaper(doi, moveIntoView) {
    selectedDoi = selectedDoi === doi ? null : doi;
    if (selectedDoi) {
      renderDetails(selectedDoi);
      if (moveIntoView && graph.nodeElements.has(selectedDoi)) {
        try {
          graph.nodeElements.get(selectedDoi).focus({ preventScroll: true });
        } catch (error) {
          graph.nodeElements.get(selectedDoi).focus();
        }
      }
    } else {
      resetDetails();
    }
    applyState();
  }

  function positionTooltip(event, paper) {
    var rect = canvas.getBoundingClientRect();
    tooltip.textContent = paper.title + " (" + paper.year + ")";
    tooltip.hidden = false;
    tooltip.style.left =
      Math.max(8, Math.min(event.clientX - rect.left + 14, rect.width - 260)) +
      "px";
    tooltip.style.top = Math.max(event.clientY - rect.top - 12, 8) + "px";
  }

  function updateTransform() {
    graph.viewport.setAttribute(
      "transform",
      "translate(" + transform.x + " " + transform.y + ") scale(" + transform.k + ")"
    );
  }

  function zoomAt(factor, centerX, centerY) {
    var next = Math.max(0.72, Math.min(2.8, transform.k * factor));
    var ratio = next / transform.k;
    transform.x = centerX - (centerX - transform.x) * ratio;
    transform.y = centerY - (centerY - transform.y) * ratio;
    transform.k = next;
    updateTransform();
  }

  function shapeFor(paper, x, y) {
    if (paper.kind === "conference") {
      return createSvg("rect", { x: x - 7, y: y - 7, width: 14, height: 14, rx: 2 });
    }
    if (paper.kind === "chapter") {
      return createSvg("polygon", {
        points: x + "," + (y - 9) + " " + (x + 9) + "," + y + " " + x + "," + (y + 9) + " " + (x - 9) + "," + y,
      });
    }
    return createSvg("circle", { cx: x, cy: y, r: 7.5 });
  }

  function renderGraph(data) {
    var allPapers = extractPapers();
    var allPaperByDoi = new Map(allPapers.map(function (paper) { return [paper.doi, paper]; }));
    var usableEdges = data.edges.filter(function (edge) {
      return allPaperByDoi.has(edge.source) && allPaperByDoi.has(edge.target);
    });
    var includedDois = new Set();
    usableEdges.forEach(function (edge) {
      includedDois.add(edge.source);
      includedDois.add(edge.target);
    });
    var papers = allPapers.filter(function (paper) { return includedDois.has(paper.doi); });

    if (
      papers.length !== data.included_paper_count ||
      usableEdges.length !== data.edge_count
    ) {
      throw new Error("The verified map data do not match the publication list.");
    }

    var paperByDoi = new Map(papers.map(function (paper) { return [paper.doi, paper]; }));
    var years = Array.from(new Set(papers.map(function (paper) { return paper.year; }))).sort(function (a, b) { return a - b; });
    var minYear = years[0];
    var maxYear = years[years.length - 1];
    var positions = new Map();
    var left = 62;
    var right = width - 62;
    var top = 76;
    var bottom = height - 52;

    years.forEach(function (year) {
      var group = papers.filter(function (paper) { return paper.year === year; }).sort(function (a, b) { return a.title.localeCompare(b.title); });
      var x = left + ((year - minYear) / Math.max(1, maxYear - minYear)) * (right - left);
      group.forEach(function (paper, index) {
        var y = group.length === 1 ? (top + bottom) / 2 : top + (index / (group.length - 1)) * (bottom - top);
        positions.set(paper.doi, { x: x, y: y });
      });
    });

    svg.replaceChildren();
    var defs = createSvg("defs");
    var marker = createSvg("marker", {
      id: "literature-map-arrow",
      viewBox: "0 0 10 10",
      refX: 8.5,
      refY: 5,
      markerWidth: 5,
      markerHeight: 5,
      orient: "auto-start-reverse",
    });
    marker.appendChild(createSvg("path", { d: "M 0 0 L 10 5 L 0 10 z" }));
    defs.appendChild(marker);
    svg.appendChild(defs);

    var viewport = createSvg("g", { class: "literature-map__viewport" });
    var axis = createSvg("g", { class: "literature-map__axis" });
    years.forEach(function (year) {
      var x = left + ((year - minYear) / Math.max(1, maxYear - minYear)) * (right - left);
      axis.appendChild(createSvg("line", { x1: x, y1: 52, x2: x, y2: bottom + 18 }));
      var label = createSvg("text", { x: x, y: 31, "text-anchor": "middle" });
      label.textContent = year;
      axis.appendChild(label);
    });
    viewport.appendChild(axis);

    var edgeLayer = createSvg("g", { class: "literature-map__edges" });
    var edgeElements = new Map();
    usableEdges.forEach(function (edge) {
      var source = positions.get(edge.source);
      var target = positions.get(edge.target);
      var middle = (source.x + target.x) / 2;
      var pathData;
      if (Math.abs(source.x - target.x) < 2) {
        var bend = source.x + 34;
        pathData = "M " + source.x + " " + source.y + " C " + bend + " " + source.y + " " + bend + " " + target.y + " " + target.x + " " + target.y;
      } else {
        pathData = "M " + source.x + " " + source.y + " C " + middle + " " + source.y + " " + middle + " " + target.y + " " + target.x + " " + target.y;
      }
      var path = createSvg("path", {
        d: pathData,
        "marker-end": "url(#literature-map-arrow)",
      });
      edgeLayer.appendChild(path);
      edgeElements.set(path, edge);
    });
    viewport.appendChild(edgeLayer);

    var nodeLayer = createSvg("g", { class: "literature-map__nodes" });
    var nodeElements = new Map();
    papers.forEach(function (paper) {
      var point = positions.get(paper.doi);
      var group = createSvg("g", {
        class: "literature-map__node literature-map__node--" + paper.kind,
        tabindex: "0",
        role: "button",
        "aria-pressed": "false",
        "aria-label": paper.title + ", " + paper.year + ", " + paper.venue,
      });
      group.appendChild(
        createSvg("path", {
          class: "literature-map__hit-area",
          d:
            "M " +
            (point.x - 17) +
            " " +
            (point.y - 17) +
            " h 34 v 34 h -34 z",
        })
      );
      group.appendChild(shapeFor(paper, point.x, point.y));
      var title = createSvg("title");
      title.textContent = paper.title + " (" + paper.year + ")";
      group.appendChild(title);

      group.addEventListener("click", function () { selectPaper(paper.doi, false); });
      group.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          selectPaper(paper.doi, false);
        }
      });
      group.addEventListener("pointerenter", function (event) { positionTooltip(event, paper); });
      group.addEventListener("pointermove", function (event) { positionTooltip(event, paper); });
      group.addEventListener("pointerleave", function () { tooltip.hidden = true; });
      nodeLayer.appendChild(group);
      nodeElements.set(paper.doi, group);
    });
    viewport.appendChild(nodeLayer);
    svg.appendChild(viewport);

    graph = {
      viewport: viewport,
      papers: papers,
      edges: usableEdges,
      paperByDoi: paperByDoi,
      positions: positions,
      nodeElements: nodeElements,
      edgeElements: edgeElements,
    };

    years.slice().reverse().forEach(function (year) {
      var option = document.createElement("option");
      option.value = year;
      option.textContent = year;
      yearSelect.appendChild(option);
    });

    nodeCount.textContent = papers.length + " / " + data.source_paper_count;
    edgeCount.textContent = usableEdges.length;
    verifiedOn.textContent = data.verified_on;
    status.hidden = true;
    resetDetails();
    applyState();
    updateTransform();
  }

  yearSelect.addEventListener("change", applyState);

  root.querySelectorAll("[data-map-action]").forEach(function (button) {
    button.addEventListener("click", function () {
      var action = button.getAttribute("data-map-action");
      if (action === "zoom-in") zoomAt(1.22, width / 2, height / 2);
      if (action === "zoom-out") zoomAt(1 / 1.22, width / 2, height / 2);
      if (action === "reset") {
        transform = { x: 0, y: 0, k: 1 };
        selectedDoi = null;
        yearSelect.value = "all";
        resetDetails();
        applyState();
        updateTransform();
      }
    });
  });

  svg.addEventListener("wheel", function (event) {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    var point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    var local = point.matrixTransform(svg.getScreenCTM().inverse());
    zoomAt(event.deltaY < 0 ? 1.1 : 1 / 1.1, local.x, local.y);
  }, { passive: false });

  var drag = null;
  svg.addEventListener("pointerdown", function (event) {
    if (event.target.closest && event.target.closest(".literature-map__node")) return;
    drag = { x: event.clientX, y: event.clientY, tx: transform.x, ty: transform.y };
    svg.setPointerCapture(event.pointerId);
    svg.classList.add("is-panning");
  });
  svg.addEventListener("pointermove", function (event) {
    if (!drag) return;
    var scaleX = width / Math.max(1, svg.clientWidth);
    var scaleY = height / Math.max(1, svg.clientHeight);
    transform.x = drag.tx + (event.clientX - drag.x) * scaleX;
    transform.y = drag.ty + (event.clientY - drag.y) * scaleY;
    updateTransform();
  });
  function endDrag(event) {
    if (!drag) return;
    drag = null;
    svg.classList.remove("is-panning");
    if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
  }
  svg.addEventListener("pointerup", endDrag);
  svg.addEventListener("pointercancel", endDrag);

  fetch(sourceUrl, { credentials: "same-origin" })
    .then(function (response) {
      if (!response.ok) throw new Error("Map data request failed.");
      return response.json();
    })
    .then(renderGraph)
    .catch(function (error) {
      status.hidden = false;
      status.textContent = "The verified literature map could not be loaded. The complete publication list remains available below.";
      root.classList.add("has-map-error");
      if (window.console) console.error(error);
    });
})();
