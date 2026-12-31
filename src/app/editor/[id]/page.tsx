import { StudioShell } from "@/components/StudioShell";
import { VideoEditor } from "@/components/VideoEditor";

export default async function EditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <StudioShell>
      <VideoEditor projectId={id} />
    </StudioShell>
  );
}
