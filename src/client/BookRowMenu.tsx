import { PencilIcon } from '@/client/PencilIcon'
import { RowMenu } from '@/client/RowMenu'
import { TrashIcon } from '@/client/TrashIcon'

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
          label: 'Delete book',
          icon: <TrashIcon className="row-menu-item-icon" />,
          destructive: true,
          onSelect: onDelete,
        },
      ]}
    />
  )
}
