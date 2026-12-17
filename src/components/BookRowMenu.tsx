import { PencilIcon } from '@/generated/icons/PencilIcon'
import { RowMenu } from '@/components/RowMenu'
import { TrashIcon } from '@/generated/icons/TrashIcon'

interface BookRowMenuProps {
  title: string
  disabled: boolean
  onRename: () => void
  onDelete: () => void
}

export function BookRowMenu({ title, disabled, onRename, onDelete }: BookRowMenuProps) {
  return (
    <RowMenu
      label={`Actions for ${title}`}
      disabled={disabled}
      items={[
        {
          label: 'Rename',
          icon: <PencilIcon className="row-menu-item-icon" />,
          onSelect: onRename,
        },
        {
          label: 'Delete',
          icon: <TrashIcon className="row-menu-item-icon" />,
          destructive: true,
          onSelect: onDelete,
        },
      ]}
    />
  )
}
