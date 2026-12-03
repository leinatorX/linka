import { nextTick, onMounted, onUnmounted, watch, type Ref } from "vue";

export interface UseNativeDialogOptions {
  /** 是否允许点击遮罩外部关闭（对应 closedby="any"）；默认 true */
  lightDismiss?: boolean;
}

/**
 * 统一管理原生 <dialog> 的模态打开/关闭生命周期与轻触关闭回退。
 *
 * 设计意图：
 * 1. 通过原生 showModal() 自动获得 Top Layer、页面 inert、焦点陷阱、Esc 关闭与焦点归还。
 * 2. 将原生 close/cancel 事件同步回 Vue 响应式状态，避免双源状态漂移。
 * 3. 在不支持 HTMLDialogElement.prototype.closedBy 的浏览器（如 Safari）中，
 *    采用 pointerdown + pointerup 坐标边界判定作为轻触关闭回退，避免拖拽选字误关弹窗。
 */
export function useNativeDialog(
  dialogRef: Ref<HTMLDialogElement | null>,
  isOpen: () => boolean,
  onClose: () => void,
  options: UseNativeDialogOptions = {}
) {
  const lightDismiss = options.lightDismiss ?? true;
  const supportsClosedBy = typeof HTMLDialogElement !== "undefined" && "closedBy" in HTMLDialogElement.prototype;

  let pressedOutside = false;
  // 实际绑定监听的 <dialog> 元素，卸载时用它移除监听。
  let boundDialog: HTMLDialogElement | null = null;

  function isPointerOutside(event: PointerEvent, dialog: HTMLDialogElement): boolean {
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom
    );
  }

  function handleClose() {
    if (isOpen()) {
      onClose();
    }
  }

  function handlePointerDown(event: PointerEvent) {
    const dialog = dialogRef.value;
    if (!dialog || !lightDismiss || supportsClosedBy) return;
    pressedOutside = isPointerOutside(event, dialog);
  }

  function handlePointerUp(event: PointerEvent) {
    const dialog = dialogRef.value;
    if (!dialog || !lightDismiss || supportsClosedBy) return;
    if (pressedOutside && isPointerOutside(event, dialog)) {
      dialog.close();
    }
    pressedOutside = false;
  }

  async function syncDialogOpen(open: boolean) {
    await nextTick();
    const dialog = dialogRef.value;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }

  watch(isOpen, (open) => {
    void syncDialogOpen(open);
  });

  onMounted(() => {
    const dialog = dialogRef.value;
    if (!dialog) return;
    // 记录实际绑定的元素：卸载时模板 ref 可能已被置空，那时再取就拿不到监听目标了。
    boundDialog = dialog;
    dialog.addEventListener("close", handleClose);
    if (lightDismiss && !supportsClosedBy) {
      dialog.addEventListener("pointerdown", handlePointerDown);
      dialog.addEventListener("pointerup", handlePointerUp);
    }
    if (isOpen()) {
      void syncDialogOpen(true);
    }
  });

  onUnmounted(() => {
    const dialog = boundDialog;
    if (!dialog) return;
    boundDialog = null;
    dialog.removeEventListener("close", handleClose);
    dialog.removeEventListener("pointerdown", handlePointerDown);
    dialog.removeEventListener("pointerup", handlePointerUp);
    if (dialog.open) {
      dialog.close();
    }
  });

  return {
    closedByAttr: lightDismiss ? "any" : "closerequest"
  };
}
