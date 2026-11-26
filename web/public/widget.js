(() => {
  const script = document.currentScript;
  const salon = script?.dataset.salon;
  if (!salon) return;
  const url = new URL(
    "/book/" + encodeURIComponent(salon) + "?chat",
    script.src,
  );
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Chat with reception";
  Object.assign(button.style, {
    position: "fixed",
    right: "20px",
    bottom: "20px",
    zIndex: "2147483646",
    background: "#214c40",
    color: "white",
    border: 0,
    borderRadius: "24px",
    padding: "14px 20px",
    cursor: "pointer",
    font: "600 16px system-ui",
  });
  let frame;
  button.onclick = () => {
    if (frame) {
      frame.remove();
      frame = null;
      button.textContent = "Chat with reception";
      return;
    }
    frame = document.createElement("iframe");
    frame.src = url.href;
    frame.title = "Salon booking and reception";
    frame.allow = "microphone";
    Object.assign(frame.style, {
      position: "fixed",
      right: "12px",
      bottom: "80px",
      width: "min(460px,94vw)",
      height: "min(680px,75vh)",
      border: "1px solid #cdd6d0",
      borderRadius: "18px",
      background: "white",
      zIndex: "2147483646",
    });
    document.body.append(frame);
    button.textContent = "Close reception";
  };
  document.body.append(button);
})();
